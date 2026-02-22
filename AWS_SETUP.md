# 🚀 WorkDNA: In-Depth AWS EventBridge & Lambda Setup Guide

This document provides a comprehensive, step-by-step walkthrough to connect your WorkDNA local backend to a serverless AWS ecosystem. By the end of this guide, every task you create or update locally will trigger an automated response in the AWS cloud.

---

## 🏗️ Architecture Overview

Before we start, it's helpful to understand the flow of data:
1. **Local Server**: When you create a task, `server.js` calls `eventbridge.js`.
2. **AWS EventBridge**: Your local server (using your credentials) pushes a JSON event to the AWS default event bus.
3. **Event Rule**: An EventBridge Rule "listens" for events with the source `workdna.app`.
4. **AWS Lambda**: The rule triggers your Lambda function, passing the task data for processing.

---

## 🛠️ Phase 1: Create your Cloud "Consumer" (Lambda)

The Lambda function is where your code runs in the cloud.

1.  **Open the Console**: Navigate to [AWS Lambda](https://console.aws.amazon.com/lambda).
2.  **Start Creation**: Click the orange **Create function** button.
3.  **Basic Information**:
    *   **Option**: Select `Author from scratch`.
    *   **Function name**: `WorkDNA-EventHandler` (you can name it anything, but let's stay consistent).
    *   **Runtime**: Select `Node.js 20.x` or higher.
    *   **Architecture**: `x86_64` (default).
4.  **Permissions**: Leave "Change default execution role" as is (AWS will create a basic logging role for you).
5.  **Finish**: Click **Create function**.
6.  **Add Your Code**:
    *   In the **Code** window, find the file tree on the left.
    *   Open `index.mjs` (or `index.js`).
    *   Delete everything inside and paste the contents of your local `lambda/index.js` file.
    *   **Crucial**: Click the **Deploy** button at the top of the code editor. If you don't click Deploy, your changes won't be saved!

---

## 🚦 Phase 2: Create the "Traffic Controller" (EventBridge)

Now we need a rule that tells AWS: "When an event comes from WorkDNA, send it to our Lambda."

1.  **Go to EventBridge**: Search for **EventBridge** in the AWS top search bar.
2.  **Access the Default Bus**:
    *   On the left sidebar, click **Buses** > **Event buses**.
    *   Click on the **default** bus. (We use the default bus for simplicity).
3.  **Start the Rule**:
    *   In the "Rules" section for the default bus, click **Create rule**.
4.  **Step 1: Define Rule Detail**:
    *   **Name**: `WorkDNA-Event-Router`.
    *   **Rule type**: `Rule with an event pattern`.
    *   Click **Next**.
5.  **Step 2: Build Event Pattern**:
    *   **Event source**: Select `Other`.
    *   **Creation method**: Scroll down to **Event pattern** and select `Custom pattern (JSON editor)`.
    *   **Pattern JSON**: Paste the following:
      ```json
      {
        "source": ["workdna.app"]
      }
      ```
    *   *Explanation*: This tells AWS only to catch events labeled as coming from our app.
    *   Click **Next**.
6.  **Step 3: Select Target**:
    *   **Target types**: `AWS service`.
    *   **Select a target**: `Lambda function`.
    *   **Function**: Choose your `WorkDNA-EventHandler` from the dropdown.
    *   Click **Next**.
7.  **Steps 4 & 5 (Tags & Review)**: Click **Next** through tags, then click **Create rule**.

---

## 🔑 Phase 3: Finalize Local Configuration

Your local computer needs "permission" to talk to your AWS account.

1.  **Check your `.env`**: Make sure your `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` correspond to an IAM user that has the `AmazonEventBridgeFullAccess` (or similar) policy attached.
2.  **Verify Region**: Ensure `AWS_REGION` in `.env` matches the region where you created your Lambda and Rule (e.g., `us-east-1`).
3.  **Bus Name**: Ensure `EVENTBRIDGE_BUS_NAME=default`.

---

## 🧪 Phase 4: The Moment of Truth (Testing)

1.  **Run Server**: Start your backend (`npm start`).
2.  **Trigger Event**: Go to the WorkDNA dashboard and **Create a Task**.
3.  **Local Check**: Look at your terminal console. You should see:
    > `EventBridge: Event "TaskCreated" emitted successfully.`
4.  **Cloud Check**:
    *   In the AWS Console, go back to your **Lambda function**.
    *   Click the **Monitor** tab.
    *   Click **View CloudWatch logs**.
    *   Wait about 30 seconds, then click the latest **Log Stream**.
    *   **Success!** You should see the task data printed in the logs!

## 🚨 Fixing "AccessDeniedException" (EventBridge or SNS)

If you see an error saying `not authorized to perform: events:PutEvents` or `SNS:Publish`, follow these steps:

1.  Open the [IAM Console](https://console.aws.amazon.com/iam).
2.  Click **Users** on the left and select `User1` (the user whose keys are in your `.env`).
3.  Click **Add permissions** -> **Add permissions**.
4.  Select **Attach policies directly**.
5.  Search for and check **BOTH**:
    *   `AmazonEventBridgeFullAccess`
    *   `AmazonSNSFullAccess`
6.  Click **Next** and then **Add permissions**.
7.  **Restart your server** and try again.

---

### Alternative (Least Privilege Policy)
If you prefer not to give full access, use this custom inline policy. Click **Create inline policy**, select the **JSON** tab, and paste:

```json
{
    "Version": "2012-10-17",
    "Statement": [
        {
            "Effect": "Allow",
            "Action": [
                "events:PutEvents",
                "sns:Publish"
            ],
            "Resource": [
                "arn:aws:events:us-east-1:856567377516:event-bus/default",
                "arn:aws:sns:us-east-1:856567377516:WorkDNA-Burnout-Alerts"
            ]
        }
    ]
}
```

---

## 📢 Phase 5: Set Up SNS for Instant Burnout Mails

This phase allows WorkDNA to send you an email alert the second your workload hits the "HIGH" zone.

1.  **Go to SNS**: Search for **SNS** (Simple Notification Service) in the AWS top search bar.
2.  **Create a Topic**:
    *   On the dashboard, click **Topics** -> **Create topic**.
    *   **Type**: Select `Standard`.
    *   **Name**: `WorkDNA-Burnout-Alerts`.
    *   **Display name**: `WorkDNA`.
    *   Click **Create topic**.
3.  **Create a Subscription**:
    *   In the sidebar of your new topic, click **Create subscription**.
    *   **Protocol**: Select `Email`.
    *   **Endpoint**: Enter your personal email address.
    *   Click **Create subscription**.
4.  **Confirm Subscription**:
    *   Check your email inbox. You will receive an "AWS Notification - Subscription Confirmation" email.
    *   Click the **Confirm subscription** link inside that email.
5.  **Get the ARN**:
    *   Go back to the SNS Console -> **Topics** -> click your topic.
    *   Copy the **Topic ARN** (looks like `arn:aws:sns:us-east-1:123456789012:WorkDNA-Burnout-Alerts`).
6.  **Update `.env`**:
    *   Add this to your local `.env`:
      ```env
      SNS_TOPIC_ARN=your_copied_arn_here
      ```
7.  **Restart Server**: `npm start`.

---

## ❓ Troubleshooting & Common Errors

*   **GoogleGenerativeAI (429 Too Many Requests)**: This means you've hit the rate limit for the free tier of the Gemini API. Wait a minute and try again, or check your usage in the Google AI Studio console.
*   **No Logs in CloudWatch?** Check your EventBridge Rule. Make sure the "Event Pattern" exactly matches `{"source": ["workdna.app"]}`.
*   **Region Mismatch?** If you create the Lambda in `us-west-2` but your `.env` says `us-east-1`, they won't talk to each other.
