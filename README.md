# Quote Notebook authentication API

This API is the server side required for email verification, password reset, invite-only registration, account blocking, and server-side rate limits. GitHub Pages alone cannot run it. Deploy this folder to a Node.js host and configure SMTP before connecting the page to it.

## Configure and run

Use Node.js 20 or newer. Copy `.env.example` to `.env` locally (do not commit `.env`) and set every value. Use unique random secrets of at least 32 characters for `SESSION_SECRET` and `ADMIN_TOKEN`. Configure SMTP with a real transactional mail provider. `PUBLIC_ORIGIN` must exactly match the deployed site origin, and `RESET_URL` must point to a reset page on that site. Install dependencies with `npm install`, then run `npm start`.

The sample file uses process environment variables directly; load them using your hosting provider's secret settings. Do not put SMTP passwords, admin tokens, or session secrets in the website HTML or a public GitHub repository.

## Endpoints

- `POST /api/auth/register` — JSON `{ "email", "password", "displayName", "accessCode" }`. Passwords require 12 or more characters. Registration consumes one enabled invite and emails a verification link.
- `POST /api/auth/verify` — JSON `{ "token" }` from the verification link.
- `POST /api/auth/login` — JSON `{ "email", "password" }`; sets an HTTP-only, same-site session cookie after email verification.
- `POST /api/auth/logout`, `GET /api/auth/me` — end or inspect the current session.
- `POST /api/auth/forgot` — JSON `{ "email" }`; response does not disclose whether the account exists.
- `POST /api/auth/reset` — JSON `{ "token", "password" }`; reset tokens expire after 30 minutes and are single use.
- Admin routes use `Authorization: Bearer <ADMIN_TOKEN>`: `GET/POST /api/admin/invites`, `PATCH/DELETE /api/admin/invites/:id`, and `PATCH /api/admin/users/:id` with `{ "disabled": true|false }`.

New invite codes are returned once by the create endpoint; only their hashes are stored. The admin token is a deployment secret, so keep invite administration in a trusted private environment. The API has a per-IP in-memory rate limit; use a shared rate-limit store if you run multiple server instances.

## Important integration step

The existing `index.html` still contains its older browser-local login/recovery flow. Pointing the website at this API requires replacing that UI flow with calls to these endpoints, adding verification and reset pages, and deploying the API plus SMTP configuration. Do not advertise email reset or multi-user authentication until that integration is deployed and configured. The notebook's quote/item storage is also still browser-local and is not separated per account by this API.
