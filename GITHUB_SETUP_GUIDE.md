> **Historical document (superseded).** It describes the retired `kumeelalnahab.com` setup, which was retired for RentIT on 2026-11-12 and now belongs to another account. Do not follow its domain, route or DNS steps. Current domains: `trkeebpro.app` (Production) and `staging.trkeebpro.app` (Staging); see `README.md`, `ARCHITECTURE.md` and `AGENTS.md`.

## 🚀 GitHub Setup for First Production Deployment

### Phase 1: Create GitHub Production Environment (5 min)

**Location:** https://github.com/Bobmor9610/bobby/settings/environments

**Steps:**

1. Click "New environment"
   - Name: `production`
   - URL: `https://kumeelalnahab.com`

2. ✅ Click "Create environment"

---

### Phase 2: Add GitHub Secrets (10 min)

**Location:** https://github.com/Bobmor9610/bobby/settings/secrets/actions

**Required Secrets:**

Before proceeding, gather these values:

| Secret | Value | Source |
|--------|-------|--------|
| `CLOUDFLARE_API_TOKEN` | `cfut_xxxxx` | https://dash.cloudflare.com/profile/api-tokens |
| `CLOUDFLARE_ACCOUNT_ID` | `507f6fe5b3957bfe68fcc7f91534c3c3` | Already have |
| `INTERNAL_PROXY_SECRET` | ??? | Ask your team |
| `JWT_SECRET` | ??? | Ask your team |
| `SUPABASE_PUBLISHABLE_KEY` | ??? | Ask your team |
| `SUPABASE_SECRET_KEY` | ??? | Ask your team |
| `SYNC_TOKEN` | ??? | Ask your team |
| `TECHNICIAN_APP_API_KEY` | ??? | Ask your team |
| `CLOUDFLARE_R2_TOKEN` | `cfat_xxxxx` | https://dash.cloudflare.com/profile/api-tokens |
| `AWS_ACCESS_KEY_ID` | ??? | Your AWS account |
| `AWS_SECRET_ACCESS_KEY` | ??? | Your AWS account |
| `REACT_APP_SUPABASE_URL` | `https://ebpdlfweiojtqwrragzc.supabase.co` | Already have |
| `REACT_APP_SUPABASE_PUBLISHABLE_KEY` | ??? | Ask your team |

**Steps for each secret:**

1. Click "New repository secret"
2. Name: Enter exact name (e.g., `CLOUDFLARE_API_TOKEN`)
3. Value: Paste the value (never edit after creation)
4. Click "Add secret"

✅ Repeat for all 12+ secrets

---

### Phase 3: Cloudflare Setup (10 min)

**Create Cloudflare API Token:**

1. Go to: https://dash.cloudflare.com/profile/api-tokens
2. Click "Create Token"
3. Choose "Edit Cloudflare Workers" template
4. Permissions:
   - ✅ Cloudflare Workers Scripts - Edit
   - ✅ Cloudflare Workers KV Storage - Edit
   - ✅ Cloudflare Workers R2 Storage - Edit
5. Account Resources: Select your account
6. Zone Resources: All zones
7. Click "Continue to summary"
8. Click "Create Token"
9. **Copy the token immediately** → Add to GitHub as `CLOUDFLARE_API_TOKEN`

**Create R2 API Token:**

1. Go to: https://dash.cloudflare.com/profile/api-tokens
2. Click "Create Token"
3. Choose "Create Custom Token"
4. Permissions:
   - ✅ Cloudflare R2 - All - Edit
5. Account Resources: Select your account
6. Click "Create Token"
7. **Copy the token immediately** → Add to GitHub as `CLOUDFLARE_R2_TOKEN`

**Create AWS Credentials (if using S3):**

1. Go to: https://console.aws.amazon.com/iam/home
2. Click "Users" → "Create user"
3. Attach policy: `AmazonS3FullAccess`
4. Create access keys → Copy credentials
5. Add to GitHub as:
   - `AWS_ACCESS_KEY_ID`
   - `AWS_SECRET_ACCESS_KEY`

---

### Phase 4: Verify Setup (5 min)

**Checklist:**

```bash
# ✅ Check GitHub Environment exists
curl -H "Authorization: token YOUR_GITHUB_PAT" \
  https://api.github.com/repos/Bobmor9610/bobby/environments

# ✅ Check GitHub Secrets
curl -H "Authorization: token YOUR_GITHUB_PAT" \
  https://api.github.com/repos/Bobmor9610/bobby/actions/secrets
```

**OR simply:**

1. Go to: https://github.com/Bobmor9610/bobby/settings/environments
   - Should show "production" environment ✓

2. Go to: https://github.com/Bobmor9610/bobby/settings/secrets/actions
   - Should show 12+ secrets ✓

---

### Phase 5: Test with Staging Branch (5-10 min)

**First deployment:**

```bash
git push origin develop/supabase-staging
```

**Monitor:**
- Go to: https://github.com/Bobmor9610/bobby/actions
- Click the new workflow run
- Watch the logs

**Expected flow:**
1. ✅ Checkout code
2. ✅ Security check passes
3. ✅ Install dependencies
4. ✅ Build frontend
5. ✅ Deploy Edge API
6. ✅ Deploy Frontend
7. ✅ Health check passes

**If any step fails:**
- Click the failed step to see logs
- Common issues:
  - `Error: Secrets not found` → Add missing GitHub Secrets
  - `Error: Unauthorized` → Check API token permission
  - `Error: Custom domain not found` → Configure domain in Cloudflare first

---

### Phase 6: Production Deployment (2 min)

**Once staging succeeds:**

```bash
git push origin main
```

**Or create a release:**

```bash
git tag -a v1.0.0 -m "Production Release"
git push origin v1.0.0
```

**Monitor at:**
- https://github.com/Bobmor9610/bobby/actions

**Verify deployment:**
- Frontend: https://kumeelalnahab.com (should load ✓)
- API: https://api.kumeelalnahab.com/api/health (should respond ✓)

---

## 🔒 Security Best Practices

### DO's:
- ✅ Store secrets in GitHub, NOT in code
- ✅ Rotate API tokens every 90 days
- ✅ Use different tokens for staging vs production
- ✅ Clear terminal history after setup
- ✅ Use GitHub's audit logs to track secret access

### DON'Ts:
- ❌ Never paste secrets in chat or emails
- ❌ Never commit `.env` file with real values
- ❌ Never share GitHub API tokens
- ❌ Never use same token for multiple purposes
- ❌ Never store secrets in code comments

---

## 🐛 Troubleshooting

### "Workflow says secrets not found"
```
→ Go to https://github.com/Bobmor9610/bobby/settings/secrets/actions
→ Verify all secrets are added
→ Re-run workflow
```

### "Deployment fails with authentication error"
```
→ Check API token expiration
→ Verify token has correct permissions (Edit Workers, Edit R2)
→ Create new token and update GitHub Secret
```

### "Custom domain not recognized"
```
→ Go to https://dash.cloudflare.com/sites/your-domain.com
→ Check DNS records are pointing to Cloudflare nameservers
→ Wait 24 hours for DNS propagation
```

### "Health check returns 503"
```
→ Go to Cloudflare dashboard
→ Check Worker deployment status
→ Review error logs in Cloudflare
→ Check if database is accessible
```

---

## 📞 Getting Help

**For GitHub issues:**
- Check https://github.com/Bobmor9610/bobby/actions for workflow logs
- GitHub support: https://support.github.com

**For Cloudflare issues:**
- Check Cloudflare dashboard: https://dash.cloudflare.com
- Cloudflare support: https://support.cloudflare.com

**For project-specific issues:**
- Check docs/CLOUDFLARE_DEPLOYMENT.md
- Check docs/GITHUB_CLOUDFLARE_INTEGRATION.md

---

**Status**: Ready for setup
**Estimated Time**: 40 minutes total
**Difficulty**: Medium (follow each step carefully)

**Next Step**: Start with Phase 1!
