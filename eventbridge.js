import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import 'dotenv/config';

const REGION = process.env.AWS_REGION || "us-east-1";
const BUS_NAME = process.env.EVENTBRIDGE_BUS_NAME || "default";

const client = new EventBridgeClient({
    region: REGION,
    credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
    }
});

/**
 * Emits an event to AWS EventBridge
 * @param {Object} detail - The data to send
 * @param {string} detailType - The type of event (e.g. 'TaskCreated')
 */
export async function emitTaskEvent(detail, detailType) {
    try {
        const command = new PutEventsCommand({
            Entries: [
                {
                    Source: "workdna.app",
                    DetailType: detailType,
                    Detail: JSON.stringify(detail),
                    EventBusName: BUS_NAME,
                    Time: new Date()
                }
            ]
        });

        const result = await client.send(command);
        console.log(`EventBridge: Event "${detailType}" emitted successfully.`, result.Entries[0].EventId);
        return result;
    } catch (err) {
        console.error(`EventBridge Error (${detailType}):`, err);
    }
}
