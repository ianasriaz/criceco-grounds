# CricEco Ground Management Platform

Standalone AWS microservice & web platform for managing local Pakistani cricket grounds, dynamic slots/pricing, manual JazzCash/EasyPaisa/Raast/Bank payment verification, Ground Owner approvals, and real-time API/webhook sync with the CricEco mobile app.

## Architecture Overview

- **`apps/api`** — NestJS 11 + TypeScript (Hexagonal / Clean Architecture: `domain` -> `application` -> `infrastructure` -> `interfaces`) + Prisma + PostgreSQL 17 (`btree_gist` exclusion constraint against double-booking & unique Transaction ID anti-fraud index).
- **`apps/web`** — Next.js 15 App Router + Tailwind CSS with 1:1 **CricEco Design System** parity (`#092328`, `#12544F`, `#3A9A72`, `#8BBB92`, `#F3F7F5`, Sora + Manrope, Lucide icons).
- **`packages/shared`** — Shared TypeScript enums, integer PKR money/commission helpers, Zod schemas, and CricEco design tokens.
- **`infra/cdk`** — Modular AWS CDK (TypeScript) Infrastructure as Code: Zero-NAT VPC, RDS PostgreSQL 17, Amazon Cognito, S3 + CloudFront OAC, ECR + ECS Fargate + ALB + CloudFront HTTPS, AWS Amplify (Next.js SSR), EventBridge 1-min Lambda worker, Secrets Manager, CloudWatch Dashboard & Alarms, and GitHub Actions OIDC CI/CD.

## Local Quickstart

```bash
# 1. Copy environment variables
cp .env.example .env

# 2. Start PostgreSQL 17
pnpm db:up

# 3. Install dependencies
pnpm install

# 4. Run database migrations & seed 436 Pakistan cities + local demo fixtures
pnpm db:migrate
pnpm db:seed

# 5. Start API (http://localhost:4000/api/docs) and Web (http://localhost:3000)
pnpm dev:api
pnpm dev:web
```
