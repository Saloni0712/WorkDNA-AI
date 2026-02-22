/* =============================================
   WorkDNA — Auth Module
   Cognito signup/login/confirm + JWT middleware
   ============================================= */

import jwt from 'jsonwebtoken';
import jwksClient from 'jwks-rsa';
import {
    CognitoIdentityProviderClient,
    SignUpCommand,
    ConfirmSignUpCommand,
    InitiateAuthCommand
} from '@aws-sdk/client-cognito-identity-provider';
import 'dotenv/config';
import crypto from 'crypto';

const REGION = process.env.AWS_REGION || 'us-east-1';
const USER_POOL_ID = process.env.COGNITO_USER_POOL_ID;
const CLIENT_ID = process.env.COGNITO_CLIENT_ID;
const CLIENT_SECRET = process.env.COGNITO_CLIENT_SECRET;

const cognitoClient = new CognitoIdentityProviderClient({
    region: REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
    }
});

function calculateSecretHash(username) {
    if (!CLIENT_SECRET) return undefined;
    const hmac = crypto.createHmac('sha256', CLIENT_SECRET);
    hmac.update(username + CLIENT_ID);
    return hmac.digest('base64');
}

// JWKS client for verifying Cognito tokens
const jwks = jwksClient({
    jwksUri: `https://cognito-idp.${REGION}.amazonaws.com/${USER_POOL_ID}/.well-known/jwks.json`,
    cache: true,
    rateLimit: true
});

function getSigningKey(header, callback) {
    jwks.getSigningKey(header.kid, (err, key) => {
        if (err) return callback(err);
        callback(null, key.getPublicKey());
    });
}

// ─── JWT Verification Middleware ───
export function verifyToken(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];

    jwt.verify(token, getSigningKey, {
        algorithms: ['RS256'],
        issuer: `https://cognito-idp.${REGION}.amazonaws.com/${USER_POOL_ID}`
    }, (err, decoded) => {
        if (err) {
            console.error('Token verification failed:', err.message);
            return res.status(401).json({ error: 'Invalid or expired token' });
        }
        // Attach user info to request
        req.user = {
            userId: decoded.sub,
            email: decoded.email || decoded['cognito:username'],
            name: decoded.name || decoded.email || decoded['cognito:username']
        };
        next();
    });
}

// ─── Auth Routes ───
export function registerAuthRoutes(app) {

    // Sign Up
    app.post('/auth/signup', async (req, res) => {
        try {
            const { name, email, password } = req.body;

            const command = new SignUpCommand({
                ClientId: CLIENT_ID,
                SecretHash: calculateSecretHash(email),
                Username: email,
                Password: password,
                UserAttributes: [
                    { Name: 'email', Value: email },
                    { Name: 'name', Value: name }
                ]
            });

            const result = await cognitoClient.send(command);
            res.json({
                message: 'Sign up successful. Please check your email for a confirmation code.',
                userSub: result.UserSub,
                confirmed: result.UserConfirmed
            });
        } catch (err) {
            console.error('Signup error:', err);
            res.status(400).json({ error: err.message || 'Signup failed' });
        }
    });

    // Confirm Sign Up (email verification code)
    app.post('/auth/confirm', async (req, res) => {
        try {
            const { email, code } = req.body;

            const command = new ConfirmSignUpCommand({
                ClientId: CLIENT_ID,
                SecretHash: calculateSecretHash(email),
                Username: email,
                ConfirmationCode: code
            });

            await cognitoClient.send(command);
            res.json({ message: 'Email confirmed! You can now sign in.' });
        } catch (err) {
            console.error('Confirm error:', err);
            res.status(400).json({ error: err.message || 'Confirmation failed' });
        }
    });

    // Login
    app.post('/auth/login', async (req, res) => {
        try {
            const { email, password } = req.body;

            const command = new InitiateAuthCommand({
                AuthFlow: 'USER_PASSWORD_AUTH',
                ClientId: CLIENT_ID,
                AuthParameters: {
                    USERNAME: email,
                    PASSWORD: password,
                    ...(calculateSecretHash(email) ? { SECRET_HASH: calculateSecretHash(email) } : {})
                }
            });

            const result = await cognitoClient.send(command);
            const tokens = result.AuthenticationResult;

            res.json({
                idToken: tokens.IdToken,
                accessToken: tokens.AccessToken,
                refreshToken: tokens.RefreshToken,
                expiresIn: tokens.ExpiresIn
            });
        } catch (err) {
            console.error('Login error:', err);

            // Friendly error messages
            let msg = 'Login failed';
            if (err.name === 'NotAuthorizedException') msg = 'Incorrect email or password';
            else if (err.name === 'UserNotConfirmedException') msg = 'Please confirm your email first';
            else if (err.name === 'UserNotFoundException') msg = 'No account found with this email';

            res.status(401).json({ error: msg });
        }
    });

    // Get current user profile from token
    app.get('/auth/me', verifyToken, (req, res) => {
        res.json({
            userId: req.user.userId,
            email: req.user.email,
            name: req.user.name
        });
    });
}
