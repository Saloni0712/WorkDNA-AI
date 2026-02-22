import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import dotenv from "dotenv";

dotenv.config();

const snsClient = new SNSClient({
    region: process.env.AWS_REGION || "us-east-1",
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
});

/**
 * Sends a burnout alert email via AWS SNS
 * @param {string} userEmail 
 * @param {number} burnoutScore 
 * @param {number} tasksCount 
 */
export async function sendBurnoutAlert(userEmail, burnoutScore, tasksCount) {
    const topicArn = process.env.SNS_TOPIC_ARN;

    if (!topicArn) {
        console.warn("SNS: SNS_TOPIC_ARN not configured. Skipping alert.");
        return;
    }

    const message = `
🚨 WorkDNA High Burnout Alert

Hello,

Our systems have detected a high burnout risk for your account associated with ${userEmail}.

Current Stats:
- Burnout Score: ${burnoutScore.toFixed(2)} / 10.0
- Total Tasks Today: ${tasksCount}

Your workload is currently in the "HIGH" zone. We strongly recommend:
1. Reviewing your priority tasks.
2. Delegating or postponing non-essential items.
3. Taking a restorative break.

Remember, sustainable work patterns lead to better long-term outcomes.

Best regards,
Your WorkDNA Team 🧬
    `;

    try {
        const command = new PublishCommand({
            TopicArn: topicArn,
            Subject: "WorkDNA: High Burnout Risk Detected",
            Message: message.trim(),
        });

        await snsClient.send(command);
        console.log(`SNS: Burnout alert sent successfully to Topic: ${topicArn}`);
    } catch (err) {
        console.error("SNS: Failed to send burnout alert:", err);
    }
}
