## 🔗 GitHub & Cloudflare Integration Setup

### 📍 What We're Setting Up

- GitHub repository: `Bobmor9610/bobby`
- Cloudflare account: `kumeelalnahab@gmail.com`
- Automatic deployments on code changes
- Environment-based deployments

---

## 🚀 Step-by-Step Setup

### 1. GitHub Repository Configuration

#### 1.1 Add Required Secrets

Go to: `https://github.com/Bobmor9610/bobby/settings/secrets/actions`

Add the following secrets:

```
CLOUDFLARE_API_TOKEN=cfut_your_api_token_here
CLOUDFLARE_ACCOUNT_ID=507f6fe5b3957bfe68fcc7f91534c3c3
INTERNAL_PROXY_SECRET=your_internal_proxy_secret
JWT_SECRET=your_jwt_secret
SUPABASE_PUBLISHABLE_KEY=your_supabase_key
SUPABASE_SECRET_KEY=your_supabase_secret
SYNC_TOKEN=your_sync_token
TECHNICIAN_APP_API_KEY=your_technician_key
CLOUDFLARE_R2_TOKEN=cfat_your_r2_token
AWS_ACCESS_KEY_ID=your_aws_key
AWS_SECRET_ACCESS_KEY=your_aws_secret
REACT_APP_SUPABASE_URL=https://ebpdlfweiojtqwrragzc.supabase.co
REACT_APP_SUPABASE_PUBLISHABLE_KEY=your_supabase_public_key
```

#### 1.2 Enable GitHub Actions

1. Go to: `https://github.com/Bobmor9610/bobby/settings/actions`
2. Select **"Allow all actions and reusable workflows"**
3. Click **Save**

#### 1.3 Configure Deployment Environments

Go to: `https://github.com/Bobmor9610/bobby/settings/environments`

**Create Environment: `production`**

1. Click **New environment**
2. Name: `production`
3. Add protection rule:
   - ✅ **Required reviewers** (optional but recommended)
   - ✅ **Deployment branches** → Only `main` and `develop/supabase-staging`

---

### 2. GitHub Actions Workflow

The workflow file is already created at:
`.github/workflows/deploy-production.yml`

**Workflow Triggers:**
- ✅ Push to `main` branch
- ✅ Push to `develop/supabase-staging` branch
- ✅ Release published
- ✅ Manual trigger (workflow_dispatch)

**Workflow Steps:**
1. 🔐 Security checks (no exposed secrets)
2. 🏗️ Build frontend
3. 🧪 Run tests
4. 🚀 Deploy to Cloudflare
5. ✅ Health checks
6. 📢 Notify completion

---

### 3. Cloudflare Workers Configuration

#### 3.1 Create Cloudflare API Token

1. Go to: `https://dash.cloudflare.com/profile/api-tokens`
2. Click **Create Token**
3. Select template: **Edit Cloudflare Workers**
4. Permissions:
   - ✅ Account → Cloudflare Workers Scripts → Edit
   - ✅ Account → Cloudflare Workers KV → Edit
   - ✅ Account → Account Settings → Read
5. Copy token and save as GitHub secret: `CLOUDFLARE_API_TOKEN`

#### 3.2 Verify Account ID

```bash
npx wrangler whoami
# Output shows: Account ID: 507f6fe5b3957bfe68fcc7f91534c3c3
```

---

### 4. Custom Domain Configuration

#### 4.1 Frontend Domain (`kumeelalnahab.com`)

```toml
# frontend/wrangler.toml
routes = [
  { pattern = "kumeelalnahab.com", custom_domain = true },
  { pattern = "www.kumeelalnahab.com", custom_domain = true },
]
```

**Cloudflare Dashboard:**
1. Go to: `https://dash.cloudflare.com/`
2. Select domain: `kumeelalnahab.com`
3. Go to: **Workers** → **Routes**
4. Add route:
   - Pattern: `kumeelalnahab.com/*`
   - Service: `tarkeeb-pro-frontend`
5. Repeat for `www.kumeelalnahab.com`

#### 4.2 API Domain (`api.kumeelalnahab.com`)

```toml
# edge-api/wrangler.toml
routes = [
  { pattern = "api.kumeelalnahab.com", custom_domain = true },
]
```

**Cloudflare Dashboard:**
1. Go to: `https://dash.cloudflare.com/`
2. Select domain: `kumeelalnahab.com`
3. Go to: **Workers** → **Routes**
4. Add route:
   - Pattern: `api.kumeelalnahab.com/*`
   - Service: `tarkeeb-pro-edge-api`

#### 4.3 Verify DNS Records

```bash
nslookup kumeelalnahab.com
nslookup api.kumeelalnahab.com

# Both should resolve to Cloudflare nameservers
```

---

### 5. SSL/TLS Configuration

1. Go to: `https://dash.cloudflare.com/` → Your Domain
2. **SSL/TLS** → **Edge Certificates**
3. Settings:
   - ✅ **Full** (not Flexible)
   - ✅ **Minimum TLS Version**: 1.2
   - ✅ **Always Use HTTPS**: On
   - ✅ **HSTS**: Enabled (max-age=31536000)

---

### 6. WAF & Security Rules

**Cloudflare Dashboard:**

1. **DDoS Protection**
   - Security Level: **High**
   - Go to: **Security** → **Settings**

2. **WAF Rules** (if Enterprise)
   - Go to: **Security** → **WAF**
   - Enable: SQLi, XSS, Remote Code Execution

3. **Rate Limiting**
   - Configured in `wrangler.toml`
   - API: 100 req/min per IP
   - Auth: 10 req/min per IP
   - Excel: 5 req/min per IP

---

## ✅ Verification Checklist

### GitHub Setup
- [ ] All secrets added to GitHub Actions
- [ ] Actions are enabled
- [ ] `deploy-production.yml` exists in `.github/workflows/`
- [ ] Deployment environment created

### Cloudflare Setup
- [ ] API token created and saved
- [ ] Custom domains configured
- [ ] SSL/TLS set to Full
- [ ] HTTPS enforcement enabled
- [ ] Routes configured for both workers

### First Deployment
1. Push changes to `main`:
   ```bash
   git push origin main
   ```

2. Go to: `https://github.com/Bobmor9610/bobby/actions`
3. Watch the deployment workflow
4. Once complete, verify:
   ```bash
   curl https://kumeelalnahab.com
   curl https://api.kumeelalnahab.com/api/health
   ```

---

## 🔐 Environment-Based Deployments

### Development Deployment

Push to `develop/supabase-staging`:
```bash
git push origin develop/supabase-staging
# Deploys to: https://tarkeeb-pro-frontend.kumeelmoon9610.workers.dev
```

### Production Deployment

Push to `main` or create release:
```bash
git push origin main
# or
gh release create v1.0.0 --title "Release 1.0.0"
# Deploys to: https://kumeelalnahab.com
```

### Manual Workflow Trigger

```bash
# Trigger workflow manually
gh workflow run deploy-production.yml --ref main

# View workflow status
gh run list --workflow=deploy-production.yml
```

---

## 🚨 Troubleshooting

### "API Token is invalid"

```bash
# Verify token
curl -H "Authorization: Bearer YOUR_TOKEN" \
  https://api.cloudflare.com/client/v4/user/tokens/verify
```

### "Domain not found"

1. Ensure domain is added to Cloudflare
2. Check DNS records point to Cloudflare
3. Wait for DNS propagation (up to 24 hours)

### "Worker deployment failed"

1. Check GitHub Actions logs
2. Verify all secrets are set
3. Run locally to test:
   ```bash
   npx wrangler dev --env production
   ```

### "Rate limiting not working"

1. Check `wrangler.toml` has rate limit settings
2. Redeploy: `npx wrangler deploy --env production`
3. Wait 5 minutes for cache to clear

---

## 📊 Monitoring Deployments

### GitHub Actions Logs

```bash
# View all workflow runs
gh run list --repo Bobmor9610/bobby

# View specific run details
gh run view RUN_ID --repo Bobmor9610/bobby

# View logs
gh run view RUN_ID --log --repo Bobmor9610/bobby
```

### Cloudflare Analytics

1. Go to: `https://dash.cloudflare.com/` → Domain
2. **Analytics** → **Workers**
3. View request counts, errors, latency

### Real-time Logs

```bash
npx wrangler tail --env production
```

---

## 🔄 Continuous Deployment Flow

```
┌─────────────────┐
│  Push to main   │
├─────────────────┤
│ GitHub Actions  │
│  1. Security    │
│  2. Build       │
│  3. Test        │
│  4. Deploy      │
│  5. Health Check│
├─────────────────┤
│ Cloudflare      │
│ ✓ Live at       │
│   kumeelalnahab │
│   .com          │
└─────────────────┘
```

---

## 🎯 Next Steps

1. **Set up GitHub Secrets** (see Step 1.1)
2. **Create Cloudflare API Token** (see Step 3.1)
3. **Configure Custom Domains** (see Step 4)
4. **Test First Deployment**:
   ```bash
   git push origin develop/supabase-staging
   ```
5. **Monitor** at: `https://github.com/Bobmor9610/bobby/actions`

---

**Integration Complete!** 🎉
Your project is now ready for automated deployments to Cloudflare!

**Resources:**
- [GitHub Actions Docs](https://docs.github.com/en/actions)
- [Cloudflare Workers Docs](https://developers.cloudflare.com/workers/)
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/)
