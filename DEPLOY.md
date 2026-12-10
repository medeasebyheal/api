# Deploy backend on Render

## 1. Create a Render Web Service

- Connect the Git repository containing MedEase.
- Set the service root directory to `api`.
- Use `npm install` as the build command and `npm start` as the start command.

## 2. Configure environment variables

Add the backend's required environment variables in Render, for example:

| Variable | Required | Notes |
|----------|----------|--------|
| `MONGODB_URI` | Yes | MongoDB connection string (e.g. Atlas) |
| `JWT_SECRET` | Yes | Secret for signing JWTs |
| `CLIENT_URL` | Yes | Frontend URL hosted on Cloudflare |
| `GMAIL_USER` | No | For sending emails |
| `GMAIL_APP_PASSWORD` | No | Gmail app password |
| `SUPER_ADMIN_SECRET` | No | Only if using create-admin API |
| `R2_*` | Yes | Cloudflare R2 storage credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_PUBLIC_HOST) |

Render provides the `PORT` environment variable. The API binds to `0.0.0.0` and starts with `npm start`.

## Data migration: One Shot Lectures (topic → subject)

If you had existing One Shot Lecture documents when moving this feature from topic-level to subject-level, run a one-time migration: for each `OneShotLecture` document that has `topic` set, load the topic, set `subject` to `topic.subject`, then save (and remove `topic` once the schema no longer has it). New documents use `subject` only.

## Notes

- Point the frontend's API domain to the Render service.
- The frontend can remain hosted on Cloudflare Pages; no backend Cron Trigger is needed.

## AI MCQ verification background processing

The admin verification screen controls a persistent MongoDB job and processes batches while the screen is open. Progress is saved and can be resumed later. There is no scheduled or Cron-based background runner; configure the AI provider key (`OPENAI_API_KEY` or a `GEMINI_API_KEY` value) in Render.
