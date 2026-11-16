> **Historical document (superseded).** It describes the retired `kumeelalnahab.com` setup, which was retired for RentIT on 2026-11-12 and now belongs to another account. Do not follow its domain, route or DNS steps. Current domains: `trkeebpro.app` (Production) and `staging.trkeebpro.app` (Staging); see `README.md`, `ARCHITECTURE.md` and `AGENTS.md`.

## 📋 Action Items - الخطوات المطلوبة للنشر على Cloudflare

### ⚠️ URGENT - Security Actions

**Before deployment:**

1. ❌ **Revoke Exposed Token**
   ```bash
   # رابط: https://dash.cloudflare.com/profile/api-tokens
   # احذف أي توكن قديم قد يكون مكشوف
   ```

2. ❌ **Clear Terminal History**
   ```bash
   history -c
   ```

3. ✅ **Create New Cloudflare API Token**
   - اذهب إلى: https://dash.cloudflare.com/profile/api-tokens
   - اختر: "Create Token"
   - اختر template: "Edit Cloudflare Workers"
   - احفظ التوكن الجديد

---

## 🔧 Setup Steps

### Phase 1: Cloudflare Setup (30 min)

**1. Authenticate with Cloudflare**
```bash
npm install -g wrangler
wrangler login
wrangler whoami  # تأكد من المخرج: Account ID: 507f6fe5b3957bfe68fcc7f91534c3c3
```

**2. Set Cloudflare Secrets (Production)**
```bash
cd edge-api

# اجمع البيانات من team member ثم اجلسها هنا:
wrangler secret put INTERNAL_PROXY_SECRET --env production
wrangler secret put JWT_SECRET --env production
wrangler secret put SUPABASE_PUBLISHABLE_KEY --env production
wrangler secret put SUPABASE_SECRET_KEY --env production
wrangler secret put SYNC_TOKEN --env production
wrangler secret put TECHNICIAN_APP_API_KEY --env production
wrangler secret put CLOUDFLARE_R2_TOKEN --env production
wrangler secret put AWS_ACCESS_KEY_ID --env production
wrangler secret put AWS_SECRET_ACCESS_KEY --env production

# تأكد من الأسرار
wrangler secret list --env production
```

**3. Test Locally (Optional)**
```bash
cd edge-api
wrangler dev --env production
# اختبر في tab جديد:
curl http://localhost:8787/api/health
```

**4. Configure Custom Domains in Cloudflare Dashboard**
- رابط: https://dash.cloudflare.com/
- اختر domain: kumeelalnahab.com
- اذهب إلى: Workers → Routes
- أضف:
  - Pattern: `kumeelalnahab.com/*` → Service: `tarkeeb-pro-frontend`
  - Pattern: `www.kumeelalnahab.com/*` → Service: `tarkeeb-pro-frontend`
  - Pattern: `api.kumeelalnahab.com/*` → Service: `tarkeeb-pro-edge-api`

**5. Verify DNS Records**
```bash
nslookup kumeelalnahab.com
nslookup api.kumeelalnahab.com
# يجب أن تظهر Cloudflare nameservers
```

---

### Phase 2: GitHub Setup (20 min)

**1. Add GitHub Secrets**
- اذهب إلى: https://github.com/Bobmor9610/bobby/settings/secrets/actions
- أضف الأسرار التالية:

```
CLOUDFLARE_API_TOKEN=cfut_your_new_token_here
CLOUDFLARE_ACCOUNT_ID=507f6fe5b3957bfe68fcc7f91534c3c3

# From your team/Cloudflare
INTERNAL_PROXY_SECRET=xxx
JWT_SECRET=xxx
SUPABASE_PUBLISHABLE_KEY=xxx
SUPABASE_SECRET_KEY=xxx
SYNC_TOKEN=xxx
TECHNICIAN_APP_API_KEY=xxx
CLOUDFLARE_R2_TOKEN=xxx
AWS_ACCESS_KEY_ID=xxx
AWS_SECRET_ACCESS_KEY=xxx
REACT_APP_SUPABASE_URL=https://ebpdlfweiojtqwrragzc.supabase.co
REACT_APP_SUPABASE_PUBLISHABLE_KEY=xxx
```

**2. Enable GitHub Actions**
- اذهب إلى: https://github.com/Bobmor9610/bobby/settings/actions
- اختر: "Allow all actions and reusable workflows"

**3. Create Production Environment**
- اذهب إلى: https://github.com/Bobmor9610/bobby/settings/environments
- اضغط: "New environment"
- اسم: `production`
- اختر branches: `main` و `develop/supabase-staging`

---

### Phase 3: First Deployment (15 min)

**1. Test with Staging Branch**
```bash
# Push to staging branch
git push origin develop/supabase-staging

# Go to: https://github.com/Bobmor9610/bobby/actions
# شاهد الـ workflow يعمل
# انتظر حتى ينتهي (5-10 دقائق)
```

**2. Verify Staging Deployment**
```bash
# انتظر حتى ينتهي الـ workflow
curl https://kumeelalnahab.com
# يجب أن تحصل على 200 OK

curl https://api.kumeelalnahab.com/api/health
# يجب أن تحصل على 200 أو 401
```

**3. Deploy to Production**

Option A - عبر Push إلى main:
```bash
git switch main
git pull origin main
git merge develop/supabase-staging
git push origin main
# شاهد الـ workflow يعمل في Actions
```

Option B - عبر Release:
```bash
gh release create v1.0.0 --title "Release 1.0.0" --notes "Production deployment"
# سيشغل الـ workflow تلقائياً
```

---

## ✅ Post-Deployment Verification

بعد النشر اختبر:

```bash
# 1. Frontend Check
curl -I https://kumeelalnahab.com
# يجب: 200 OK + Security Headers

# 2. API Health
curl https://api.kumeelalnahab.com/api/health
# يجب: 200 أو 401

# 3. Security Headers
curl -I https://kumeelalnahab.com | grep -i "strict-transport\|x-frame\|csp"

# 4. SSL/TLS Check
openssl s_client -connect kumeelalnahab.com:443 -servername kumeelalnahab.com < /dev/null | grep -i "issuer\|subject"

# 5. CORS Test
curl -H "Origin: https://kumeelalnahab.com" \
  -H "Access-Control-Request-Method: GET" \
  https://api.kumeelalnahab.com
```

---

## 📊 Monitoring

بعد النشر راقب:

1. **GitHub Actions**
   - https://github.com/Bobmor9610/bobby/actions
   - شاهد workflow runs واختبر كل واحد

2. **Cloudflare Analytics**
   - https://dash.cloudflare.com/ → Select Domain → Analytics
   - شاهد requests، errors، latency

3. **Worker Logs (Real-time)**
   ```bash
   wrangler tail --env production
   ```

4. **Deployment History**
   ```bash
   wrangler deployments list --env production
   ```

---

## 🆘 Troubleshooting

### Error: "API Token is invalid"
```bash
# تحقق من التوكن
curl -H "Authorization: Bearer YOUR_TOKEN" \
  https://api.cloudflare.com/client/v4/user/tokens/verify

# أعد التوكن إذا كان غير صحيح:
wrangler secret put CLOUDFLARE_API_TOKEN  # في GitHub
```

### Error: "Domain not found"
1. تأكد من أن domain موجود في Cloudflare
2. تحقق من DNS records تشير إلى Cloudflare
3. انتظر DNS propagation (حتى 24 ساعة)

### Deployment Stuck
```bash
# شاهد logs
gh run view <RUN_ID> --log

# إعد المحاولة
gh workflow run deploy-production.yml --ref main
```

---

## 📞 Help Needed?

**If you need help with:**
- Cloudflare API Token setup → Contact platform team
- GitHub secrets → Use SECURE_CREDENTIALS.md
- Deployment logs → Check `.github/workflows/deploy-production.yml`
- Domain configuration → Check CLOUDFLARE_DEPLOYMENT.md

---

## 🎯 Success Criteria

✅ Deployment is complete when:
1. GitHub Actions workflow passes (green checkmark)
2. `https://kumeelalnahab.com` loads (200 OK)
3. `https://api.kumeelalnahab.com/api/health` responds
4. Security headers are present
5. SSL certificate is valid (HTTPS only)

---

**Timeline:**
- Phase 1 (Cloudflare): 30 min
- Phase 2 (GitHub): 20 min  
- Phase 3 (Deployment): 15-20 min
- **Total: ~1 hour**

**Ready? Start with Phase 1!** 🚀
