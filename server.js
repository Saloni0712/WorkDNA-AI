import express from 'express';
import cors from 'cors';
import { v4 as uuidv4 } from 'uuid';
import { docClient, TABLE_NAME } from './dynamodb.js';
import { PutCommand, ScanCommand, DeleteCommand, UpdateCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { verifyToken, registerAuthRoutes } from './auth.js';
import { emitTaskEvent } from './eventbridge.js';
import { sendBurnoutAlert } from './sns.js';
import { GoogleGenerativeAI } from '@google/generative-ai';
import 'dotenv/config';

const app = express();
app.use(cors());
app.use(express.json());

// Serve static frontend files
app.use(express.static('.'));

// ─── Register auth routes (public) ───
registerAuthRoutes(app);

// ─── Gemini AI client ───
const genAI = process.env.GEMINI_API_KEY ? new GoogleGenerativeAI(process.env.GEMINI_API_KEY) : null;

// ─── Create a new task (auth required) ───
app.post('/task', verifyToken, async (req, res) => {
    try {
        const { taskName, duration, deadline, effortScore } = req.body;
        const task = {
            taskId: uuidv4(),
            userId: req.user.userId,
            taskName,
            duration: Number(duration),
            effortScore: Number(effortScore) || 3,
            status: 'pending',
            createdAt: new Date().toISOString()
        };

        if (deadline) task.deadline = deadline;
        // Don't set nulls for fields in GSIs (like completedAt or deadline)
        // DynamoDB prevents indexing NULL where a String is expected.

        await docClient.send(new PutCommand({
            TableName: TABLE_NAME,
            Item: task
        }));

        // Emit EventBridge event
        emitTaskEvent(task, 'TaskCreated');

        // Check Burnout for SNS Alert
        const today = new Date().toISOString().split('T')[0];
        const userTasksData = await docClient.send(new ScanCommand({
            TableName: TABLE_NAME,
            FilterExpression: "userId = :uid AND begins_with(createdAt, :d)",
            ExpressionAttributeValues: { ":uid": req.user.userId, ":d": today }
        }));

        const stats = calculateBurnoutStats(userTasksData.Items || []);
        if (stats.level === 'HIGH') {
            await sendBurnoutAlert(req.user.email, stats.score, (userTasksData.Items || []).length);
        }

        res.status(201).json(task);
    } catch (err) {
        console.error('POST /task error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ─── Get all tasks for current user ───
app.get('/tasks', verifyToken, async (req, res) => {
    try {
        const data = await docClient.send(new ScanCommand({
            TableName: TABLE_NAME,
            FilterExpression: "userId = :uid",
            ExpressionAttributeValues: { ":uid": req.user.userId }
        }));
        res.json(data.Items || []);
    } catch (err) {
        console.error('GET /tasks error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/history', verifyToken, async (req, res) => {
    try {
        const { date, dateField = 'createdAt', isOverdue, minEffort } = req.query;
        const now = new Date().toISOString();

        let filterExpressions = ["userId = :uid"];
        let expressionAttributeValues = { ":uid": req.user.userId };
        let expressionAttributeNames = {};

        if (date) {
            filterExpressions.push(`begins_with(${dateField}, :d)`);
            expressionAttributeValues[":d"] = date;
        }

        if (isOverdue === 'true') {
            filterExpressions.push("#s = :pending AND deadline < :now");
            expressionAttributeNames["#s"] = "status";
            expressionAttributeValues[":pending"] = "pending";
            expressionAttributeValues[":now"] = now;
        }

        if (minEffort) {
            filterExpressions.push("effortScore >= :minEffort");
            expressionAttributeValues[":minEffort"] = parseInt(minEffort);
        }

        const scanParams = {
            TableName: TABLE_NAME,
            FilterExpression: filterExpressions.join(" AND "),
            ExpressionAttributeValues: expressionAttributeValues
        };

        if (Object.keys(expressionAttributeNames).length > 0) {
            scanParams.ExpressionAttributeNames = expressionAttributeNames;
        }

        const data = await docClient.send(new ScanCommand(scanParams));
        res.json(data.Items || []);
    } catch (err) {
        console.error('GET /history error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ─── Update task status (auth required, user-scoped) ───
app.put('/task/:id', verifyToken, async (req, res) => {
    try {
        const newStatus = req.body.status || 'completed';
        const isCompleted = newStatus === 'completed';
        const completedAt = isCompleted ? new Date().toISOString() : null;

        const updateParams = {
            TableName: TABLE_NAME,
            Key: { taskId: req.params.id },
            UpdateExpression: isCompleted
                ? "SET #s = :s, completedAt = :c"
                : "SET #s = :s REMOVE completedAt",
            ConditionExpression: "userId = :uid",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: {
                ":s": newStatus,
                ":uid": req.user.userId
            }
        };

        if (isCompleted) {
            updateParams.ExpressionAttributeValues[":c"] = completedAt;
        }

        await docClient.send(new UpdateCommand(updateParams));

        // Emit EventBridge event
        emitTaskEvent({ taskId: req.params.id, status: newStatus, userId: req.user.userId }, 'TaskStatusUpdated');

        // Check Burnout for SNS Alert (only if task was re-opened or kept pending)
        if (newStatus === 'pending') {
            const today = new Date().toISOString().split('T')[0];
            const userTasksData = await docClient.send(new ScanCommand({
                TableName: TABLE_NAME,
                FilterExpression: "userId = :uid AND begins_with(createdAt, :d)",
                ExpressionAttributeValues: { ":uid": req.user.userId, ":d": today }
            }));

            const stats = calculateBurnoutStats(userTasksData.Items || []);
            if (stats.level === 'HIGH') {
                await sendBurnoutAlert(req.user.email, stats.score, (userTasksData.Items || []).length);
            }
        }

        res.json({ message: "Updated", status: newStatus });
    } catch (err) {
        console.error('PUT /task/:id error:', err);
        if (err.name === 'ConditionalCheckFailedException') {
            return res.status(403).json({ error: 'Not authorized to update this task' });
        }
        res.status(500).json({ error: err.message });
    }
});

// ─── Delete a task (auth required, user-scoped) ───
app.delete('/task/:id', verifyToken, async (req, res) => {
    try {
        await docClient.send(new DeleteCommand({
            TableName: TABLE_NAME,
            Key: { taskId: req.params.id },
            ConditionExpression: "userId = :uid",
            ExpressionAttributeValues: { ":uid": req.user.userId }
        }));
        res.json({ message: "Deleted" });
    } catch (err) {
        console.error('DELETE /task/:id error:', err);
        if (err.name === 'ConditionalCheckFailedException') {
            return res.status(403).json({ error: 'Not authorized to delete this task' });
        }
        res.status(500).json({ error: err.message });
    }
});

// ─── Utility: Calculate Burnout Score ───
function calculateBurnoutStats(tasks) {
    if (!tasks || tasks.length === 0) return { score: 0, level: 'LOW', totalMinutes: 0, avgEffort: 0 };

    const totalMinutes = tasks.reduce((s, t) => s + (Number(t.duration) || 0), 0);
    const avgEffort = tasks.reduce((s, t) => s + (Number(t.effortScore) || 3), 0) / tasks.length;
    const hrs = totalMinutes / 60;

    // Algorithm: Hours worked weighted by average effort relative to baseline (3)
    const score = hrs * (avgEffort / 3);

    let level = 'LOW';
    if (score >= 6) level = 'HIGH';
    else if (score >= 3) level = 'MEDIUM';

    return { score, level, totalMinutes, avgEffort: avgEffort.toFixed(1) };
}

// ─── Gemini AI Insights ───
app.post('/ai/insights', verifyToken, async (req, res) => {
    try {
        if (!genAI) {
            return res.status(503).json({ error: 'Gemini API key not configured' });
        }

        const { tasks } = req.body;
        if (!tasks || tasks.length === 0) {
            return res.json({ insight: 'Add more tasks to get personalized AI insights about your work patterns.' });
        }

        // Calculate Burnout Metrics
        const burnoutStats = calculateBurnoutStats(tasks);
        const totalTasks = tasks.length;
        const completed = tasks.filter(t => t.status === 'completed').length;
        const pending = tasks.filter(t => t.status !== 'completed').length;
        const highEffort = tasks.filter(t => Number(t.effortScore) >= 4).length;

        // Group by day for pattern analysis
        const dayMap = {};
        tasks.forEach(t => {
            const d = (t.createdAt || '').substring(0, 10);
            if (d) {
                if (!dayMap[d]) dayMap[d] = { count: 0, effort: 0, minutes: 0 };
                dayMap[d].count++;
                dayMap[d].effort += Number(t.effortScore) || 3;
                dayMap[d].minutes += Number(t.duration) || 0;
            }
        });

        const days = Object.keys(dayMap).sort();
        const recentDays = days.slice(-7);
        const recentSummary = recentDays.map(d =>
            `${d}: ${dayMap[d].count} tasks, ${dayMap[d].minutes}m, avg effort ${(dayMap[d].effort / dayMap[d].count).toFixed(1)}`
        ).join('\n');

        const prompt = `You are WorkDNA, a friendly and supportive work pattern awareness assistant. Your goal is to help users work sustainably — NOT to maximize productivity.

Analyze this user's work data and provide 3-4 gentle, actionable insights:

CURRENT STATUS:
- Calculated Burnout Level: ${burnoutStats.level} (Score: ${burnoutStats.score.toFixed(1)})
- Total tasks: ${totalTasks} (${completed} completed, ${pending} pending)
- Total scheduled time: ${burnoutStats.totalMinutes} minutes (${(burnoutStats.totalMinutes / 60).toFixed(1)} hours)
- Average mental effort: ${burnoutStats.avgEffort}/5
- High effort tasks (4-5): ${highEffort}

RECENT DAILY BREAKDOWN:
${recentSummary || 'Not enough daily data yet.'}

RULES:
- Be warm, supportive, not judgmental
- Focus on sustainability, NOT productivity hacking
- If workload looks heavy, gently suggest lighter scheduling
- If workload is balanced, affirm the user
- Use simple language, no jargon
- Each insight should be 1-2 sentences max
- Format as a bullet list with emoji prefixes
- Do NOT diagnose burnout or give medical advice`;

        const model = genAI.getGenerativeModel({ model: 'gemini-3-flash-preview' });
        const result = await model.generateContent(prompt);
        const text = result.response.text();

        res.json({ insight: text });
    } catch (err) {
        console.error('AI Insights error:', err);
        res.status(500).json({ error: 'Failed to generate AI insights', fallback: true });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`WorkDNA API running on http://localhost:${PORT}`));

