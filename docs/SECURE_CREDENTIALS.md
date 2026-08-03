## 🔐 Secure Credentials Management

### ⚠️ Security Rules

**NEVER:**
- ❌ Commit `.env` to git
- ❌ Share credentials in chat, email, or Discord
- ❌ Store credentials in code comments
- ❌ Use the same token/key for multiple environments
- ❌ Leave credentials in terminal history

**ALWAYS:**
- ✅ Use environment variables from `.env` (locally) or platform dashboards
- ✅ Rotate credentials regularly
- ✅ Use separate credentials for dev/staging/production
- ✅ Add sensitive files to `.gitignore`
- ✅ Clear shell history: `history -c`

---

### 🛠️ Setup Instructions

#### 1. Create Local `.env` File

Copy from `.env.example` and fill in your credentials:

```bash
cp .env.example .env
```

**`.env` content (NEVER commit this):**
```
# Cloudflare R2 Storage
CLOUDFLARE_R2_TOKEN=cfat_xxxxxxxxxxxxxxxxxxxxxxxxxxxx
CLOUDFLARE_R2_ENDPOINT=https://xxxxx.r2.cloudflarestorage.com
CLOUDFLARE_R2_BUCKET=rentit-files

# AWS S3 (if needed)
AWS_ACCESS_KEY_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxx
AWS_SECRET_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
AWS_REGION=us-east-1

# Supabase Storage S3 protocol (Backend/Worker only)
SUPABASE_STORAGE_S3_ENDPOINT=https://ebpdlfweiojtqwrragzc.storage.supabase.co/storage/v1/s3
SUPABASE_STORAGE_S3_REGION=ap-northeast-1
SUPABASE_STORAGE_S3_BUCKET=rentit-files
SUPABASE_STORAGE_S3_ACCESS_KEY_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxx
SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
SUPABASE_STORAGE_PUBLIC_BASE_URL=https://ebpdlfweiojtqwrragzc.supabase.co/storage/v1/object/public
```

---

#### 2. Using Credentials in Code

**✅ CORRECT: Use environment variables**

```javascript
// src/services/r2StorageService.js
const token = process.env.CLOUDFLARE_R2_TOKEN || env?.CLOUDFLARE_R2_TOKEN;
const endpoint = process.env.CLOUDFLARE_R2_ENDPOINT || env?.CLOUDFLARE_R2_ENDPOINT;

if (!token) {
  throw new Error("CLOUDFLARE_R2_TOKEN is required");
}
```

**❌ WRONG: Hardcoded credentials**

```javascript
const token = "cfat_xxxxxx"; // ❌ NEVER DO THIS
```

---

#### 3. Cloudflare Workers (Edge API)

For Cloudflare Workers, use `wrangler.toml`:

```toml
[env.production]
vars = { CLOUDFLARE_ACCOUNT_ID = "xxx" }

[env.production.secrets]
# Leave blank - set via: npx wrangler secret put CLOUDFLARE_R2_TOKEN
```

Set secrets:
```bash
npx wrangler secret put CLOUDFLARE_R2_TOKEN --env production
npx wrangler secret put SUPABASE_STORAGE_S3_ACCESS_KEY_ID --env production
npx wrangler secret put SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY --env production
```

---

#### 4. Rotating Credentials

If credentials are exposed:

1. **Immediately revoke:**
   - Cloudflare: https://dash.cloudflare.com/ → API Tokens
   - AWS: https://console.aws.amazon.com/iam/ → Access Keys

2. **Create new credentials**

3. **Update environments:**
   - Local: Update `.env`
   - Production: Use `npx wrangler secret put` or dashboard

4. **Clear history:**
   ```bash
   history -c
   ```

---

### 📁 File Structure

```
rentit/
├── .env                    # ❌ NEVER commit (in .gitignore)
├── .env.example           # ✅ Safe template
├── edge-api/
│   ├── src/
│   │   └── services/
│   │       └── r2StorageService.js    # Uses env vars safely
│   └── wrangler.toml      # Cloudflare config
└── .gitignore            # Contains .env, .env.*
```

---

### 🔍 Security Audit Checklist

Before committing:

```bash
# Check for credentials in code
grep -r "cfat_" . --exclude-dir=node_modules
grep -r "AWS_ACCESS" . --exclude-dir=node_modules

# Verify .env is in .gitignore
cat .gitignore | grep ".env"

# Clear shell history
history -c

# Verify no credentials in git history
git log -p --all -- '.env' | head -20
```

---

### 📞 Emergency Response

If credentials were exposed in git:

1. **Revoke immediately**
2. **Create new credentials**
3. **Rewrite git history (if needed):**
   ```bash
   git filter-branch --tree-filter 'rm -f .env' HEAD
   git push origin --force
   ```

---

### 🚀 Production Deployment

Use Cloudflare/platform secrets management:

```bash
# Set secrets in production
npx wrangler secret put CLOUDFLARE_R2_TOKEN
npx wrangler secret put SUPABASE_STORAGE_S3_ACCESS_KEY_ID
npx wrangler secret put SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY
npx wrangler secret put AWS_ACCESS_KEY_ID
npx wrangler secret put AWS_SECRET_ACCESS_KEY

# Verify secrets are set (shows keys only, not values)
npx wrangler secret list
```

**Never hardcode in Bicep/Terraform — use Key Vault or Secrets Manager.**

---

### 📚 References

- Cloudflare Secrets: https://developers.cloudflare.com/workers/platform/environment-variables/#secrets
- AWS IAM: https://docs.aws.amazon.com/iam/latest/userguide/id_credentials_access-keys.html
- Environment Variables Best Practices: https://12factor.net/config
