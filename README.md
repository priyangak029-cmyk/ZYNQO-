# ZYNQO

ZYNQO is a grocery and small-shop management application designed to help shop owners and staff organise day-to-day store operations.

## What it aims to support

- Product and inventory management
- Expiry-date tracking
- Sales and shop reports for authorised roles
- Separate owner and staff workflows
- A shop assistant powered by Gemini
- English and Tamil-friendly shop workflows

> Feature availability depends on the current application build and its configuration. This repository is an evolving project.

## Technology

The repository currently includes:

- React and TypeScript
- Vite
- Tailwind CSS
- Firebase / Firestore
- Express.js
- Google Gemini API
- Zod for request validation

## Getting started

### Prerequisites

- Node.js and npm
- A configured Firebase project
- A Gemini API key for the AI assistant feature

### Setup

1. Clone this repository.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Create a local `.env` file using `.env.example` as a reference.
4. Add your own `GEMINI_API_KEY` and the required application URL configuration.
5. Configure Firebase for your own project. Do not use another person's credentials or commit private service-account keys.
6. Start the development server:

   ```bash
   npm run dev
   ```

7. Create a production build:

   ```bash
   npm run build
   ```

The Firebase client configuration and Firestore rules must match your own Firebase project before deployment. The server-side Firebase Admin authentication also needs an appropriate secure runtime identity/credential configuration.

## Security notes

- Never commit real API keys, passwords, service-account JSON files, or access tokens.
- Keep secrets in environment variables or your hosting provider's secret manager.
- Review Firestore rules and role permissions before deploying with real shop or customer data.
- Restrict Firebase API keys and configure authorised domains and APIs as appropriate.
- Do not use production customer or shop data in public demos.

## Project status

ZYNQO is an ongoing student project. Features, setup instructions, and architecture may change as development continues.

## Team and credits

Developed as a collaborative student project. Add the confirmed names and contributions of all team members here before presenting the repository publicly.

## Ownership

See [COPYRIGHT.md](COPYRIGHT.md) for the repository's ownership and reuse notice. No open-source licence is granted by this repository at this time.
