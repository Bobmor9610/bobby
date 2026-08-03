## 🚀 Cloudflare Production Deployment Guide

### 📋 Prerequisites

- ✅ Cloudflare account with Workers plan
- ✅ GitHub account with access to repository
- ✅ Domain `kumeelalnahab.com` configured in Cloudflare
- ✅ Supabase credentials configured
- ✅ All secrets set up (see below)

---

## 🔐 Security Configuration

### 1. Cloudflare API Token Setup

```bash
# Create new API token for CI/CD deployment
# https://dash.cloudflare.com/profile/api-tokens

# Permissions needed:
# - Account.Workers Scripts - Edit
# - Account.Workers KV - Edit (if using KV)
# - Zone.DNS - Edit
# - Zone.Cache Purge - Purge
```

### 2. GitHub Secrets Configuration

Set these in: `https://github.com/Bobmor9610/bobby/settings/secrets/actions`

**Required Secrets:**

```bash
# Cloudflare Authentication
CLOUDFLARE_API_TOKEN=cfut_xxxxxxxxxxxxxxxxxxxx  # API Token from Cloudflare
CLOUDFLARE_ACCOUNT_ID=507f6fe5b3957bfe68fcc7f91534c3c3

# Backend Secrets
INTERNAL_PROXY_SECRET=your-proxy-secret
JWT_SECRET=your-jwt-secret-key
SUPABASE_PUBLISHABLE_KEY=your-supabase-public-key
SUPABASE_SECRET_KEY=your-supabase-secret-key
SYNC_TOKEN=your-sync-token
TECHNICIAN_APP_API_KEY=your-technician-api-key

# Storage Secrets
CLOUDFLARE_R2_TOKEN=cfat_xxxxxxxxxxxxxxxxxxxx
SUPABASE_STORAGE_S3_ACCESS_KEY_ID=your-supabase-storage-s3-key-id
SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY=your-supabase-storage-s3-secret-access-key
AWS_ACCESS_KEY_ID=your-aws-access-key
AWS_SECRET_ACCESS_KEY=your-aws-secret-key

# Frontend Configuration
REACT_APP_SUPABASE_URL=https://ebpdlfweiojtqwrragzc.supabase.co
REACT_APP_SUPABASE_PUBLISHABLE_KEY=your-supabase-public-key
```

### 3. Set Cloudflare Secrets via CLI

```bash
# After authentication with wrangler
npx wrangler secret put INTERNAL_PROXY_SECRET --env production
npx wrangler secret put JWT_SECRET --env production
npx wrangler secret put SUPABASE_PUBLISHABLE_KEY --env production
npx wrangler secret put SUPABASE_SECRET_KEY --env production
npx wrangler secret put SYNC_TOKEN --env production
npx wrangler secret put TECHNICIAN_APP_API_KEY --env production
npx wrangler secret put CLOUDFLARE_R2_TOKEN --env production
npx wrangler secret put SUPABASE_STORAGE_S3_ACCESS_KEY_ID --env production
npx wrangler secret put SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY --env production
npx wrangler secret put AWS_ACCESS_KEY_ID --env production
npx wrangler secret put AWS_SECRET_ACCESS_KEY --env production

# Verify secrets are set
npx wrangler secret list --env production
```

---

## 🛡️ Security Hardening

### API Rate Limiting

Cloudflare Rate Limiting bindings are configured in `edge-api/wrangler.toml`:

- Login: 10 requests/minute per client IP.
- General API: 100 requests/minute per authenticated session, with IP fallback.
- Excel uploads: 5 requests/minute per authenticated session.
- Technician API: 90 requests/minute per authenticated session.

`RATE_LIMIT_*` variables are used only by the KV development fallback. Production uses the
`AUTH_RATE_LIMITER`, `API_RATE_LIMITER`, `EXCEL_RATE_LIMITER`, and `TECHNICIAN_RATE_LIMITER`
bindings.

### Security Headers (Automatically Added)

```
Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
X-XSS-Protection: 1; mode=block
Referrer-Policy: strict-origin-when-cross-origin
```

### CORS Configuration

Allowed Origins:
- `https://kumeelalnahab.com`
- `https://www.kumeelalnahab.com`
- `https://tarkeeb-pro-frontend.kumeelalnahab.workers.dev`
- Local development (for testing)

### Authentication & Authorization

- ✅ JWT-based authentication
- ✅ Role-based access control (RBAC)
- ✅ Supabase Row Level Security (RLS)
- ✅ Token expiration (7 days)
- ✅ Secure HTTP-only cookies

---

## 🚀 Deployment Steps

### Step 1: Authenticate with Cloudflare

```bash
# Use the local Wrangler package through npx
npm install

# Login to Cloudflare
npx wrangler login

# Verify authentication
npx wrangler whoami
```

### Step 2: Set Environment Secrets

```bash
# From project root
cd edge-api

# Set all required secrets
npx wrangler secret put INTERNAL_PROXY_SECRET --env production
npx wrangler secret put JWT_SECRET --env production
# ... (set all secrets from list above)
npx wrangler secret put SUPABASE_STORAGE_S3_ACCESS_KEY_ID --env production
npx wrangler secret put SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY --env production

# Verify
npx wrangler secret list --env production
```

Before deploying, run the local production preflight check:

```bash
npm run ops:preflight
```

To verify the actual Cloudflare production Worker secrets, run:

```bash
PREFLIGHT_CHECK_CLOUDFLARE=true npm run ops:preflight
```

After deploying, run the smoke checks. Checks that need credentials or sample files are skipped unless their `SMOKE_*` environment variables are set.

```bash
npm run ops:smoke
```

The smoke script defaults to `SMOKE_DRY_RUN=true`, so mutating checks such as Excel upload, technician photo upload, and order status updates are skipped by default. Only run them against dedicated test data:

```bash
SMOKE_DRY_RUN=false \
SMOKE_TEST_ORDER_ID=<test-order-id> \
SMOKE_EXCEL_FILE=./test-fixtures/smoke.xlsx \
SMOKE_PHOTO_FILE=./test-fixtures/smoke-photo.jpg \
npm run ops:smoke
```

### Step 3: Test Locally

```bash
# Test Edge API locally
cd edge-api
npx wrangler dev --env production

# In another terminal, test frontend
cd frontend
npm run dev

# Test API endpoint
curl http://localhost:8787/api/health
```

### Step 4: Deploy to Production

Apply pending Supabase migrations before deploying a Worker version that calls a new RPC.
For the batched automatic-assignment release, verify that
`20260802201449_batch_auto_assignment.sql` is present in the remote migration list before
deploying the Edge API. Deploying the Worker first will make automatic assignment fail safely
until the RPC exists.

#### Option A: Automatic Deployment (Recommended)

```bash
# GitHub Actions will deploy automatically on:
# 1. Push to `main` branch
# 2. Release creation
# 3. Manual trigger via workflow_dispatch

# View deployments at:
# https://github.com/Bobmor9610/bobby/actions
```

#### Option B: Manual Deployment

```bash
# From project root

# 1. Build frontend
cd frontend
npm run build
cd ..

# 2. Deploy Edge API
cd edge-api
npx wrangler deploy --env production
cd ..

# 3. Deploy Frontend
cd frontend
npx wrangler deploy --env production
cd ..

echo "✅ Deployment complete!"
echo "Frontend: https://kumeelalnahab.com"
echo "API: https://api.kumeelalnahab.com"
```

---

## 📊 Post-Deployment Verification

### 1. Check Frontend

```bash
curl -I https://kumeelalnahab.com
# Should return 200 OK with security headers
```

### 2. Check API Health

```bash
curl https://api.kumeelalnahab.com/api/health
# Should return 200 or 401 (unauthenticated is ok)
```

### 3. Verify SSL/TLS

```bash
# Visit in browser
https://kumeelalnahab.com

# Check certificate
openssl s_client -connect kumeelalnahab.com:443 -servername kumeelalnahab.com
```

### 4. Test Rate Limiting

```bash
# Make multiple requests quickly
for i in {1..15}; do
  curl https://api.kumeelalnahab.com/api/users/login
done
# After ~10 requests, should get 429 (Too Many Requests)
```

### 5. Check Security Headers

```bash
curl -I https://kumeelalnahab.com | grep -E "Strict-Transport|X-Frame|CSP"
```

---

## 🔍 Monitoring & Debugging

### View Worker Logs

```bash
# View tail logs in real-time
npx wrangler tail --env production
```

### Monitor Performance

1. Go to: https://dash.cloudflare.com/
2. Select account
3. Workers → Your Workers
4. Select `tarkeeb-pro-edge-api`
5. Go to "Analytics" tab

### Monitor Frontend

1. Go to: https://dash.cloudflare.com/
2. Select domain `kumeelalnahab.com`
3. Go to "Analytics" tab

---

## 🚨 Emergency Procedures

### Rollback Deployment

```bash
# Redeploy previous version
git checkout HEAD~1
npx wrangler deploy --env production
```

### Disable Rate Limiting (if issues)

Change the relevant `ratelimits.simple.limit` value in `edge-api/wrangler.toml`, review the
impact, and redeploy. Do not rely on `RATE_LIMIT_*` variables in production because they only
control the local KV fallback.

### Check Deployment History

```bash
# View recent deployments
npx wrangler deployments list --env production

# View specific deployment details
npx wrangler deployments view <deployment-id> --env production
```

---

## 📞 Support & Troubleshooting

### Common Issues

| Issue | Solution |
|-------|----------|
| 502 Bad Gateway | Check API health, verify Supabase connection |
| 403 Forbidden | Verify CORS settings and API tokens |
| 429 Too Many Requests | Rate limit exceeded, wait or increase limits |
| SSL Certificate Error | Force Cloudflare Full SSL in dashboard |

### Check Cloudflare Settings

1. **DNS Records**: https://dash.cloudflare.com/ → DNS
2. **SSL/TLS**: https://dash.cloudflare.com/ → SSL/TLS → Full
3. **Workers**: https://dash.cloudflare.com/ → Workers
4. **Page Rules**: https://dash.cloudflare.com/ → Page Rules

---

## 🔐 Security Checklist

- ✅ All secrets set in GitHub and Cloudflare
- ✅ `.env` file in `.gitignore`
- ✅ No hardcoded credentials in code
- ✅ HTTPS only (TLS 1.2+)
- ✅ Rate limiting enabled
- ✅ WAF rules enabled (DDoS, SQLi, XSS)
- ✅ CORS restricted to known domains
- ✅ Security headers configured
- ✅ JWT tokens expire
- ✅ RBAC enforced on all endpoints

---

## 📚 References

- [Cloudflare Workers Documentation](https://developers.cloudflare.com/workers/)
- [Wrangler CLI Reference](https://developers.cloudflare.com/workers/wrangler/install-and-update/)
- [GitHub Actions Documentation](https://docs.github.com/en/actions)
- [Supabase Authentication](https://supabase.com/docs/guides/auth)
- [Security Best Practices](https://owasp.org/www-project-top-ten/)

---

**Last Updated**: July 2026
**Version**: 1.0
