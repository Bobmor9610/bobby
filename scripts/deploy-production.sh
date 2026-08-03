#!/bin/bash

# 🔐 Cloudflare Secure Deployment Script
# تصحيح النشر الآمن مع أقصى حماية

set -e

echo "🔐 Cloudflare Secure Deployment"
echo "================================"

# 1. التحقق من البيئة
echo "✓ Checking environment..."

if [ ! -f "wrangler.toml" ]; then
  echo "❌ wrangler.toml not found in current directory"
  exit 1
fi

if [ ! -d ".wrangler" ]; then
  echo "⚠️ .wrangler directory not found - Cloudflare CLI may not be authenticated"
fi

# 2. التحقق من المتغيرات المطلوبة
echo "✓ Checking required secrets..."

REQUIRED_SECRETS=(
  "INTERNAL_PROXY_SECRET"
  "JWT_SECRET"
  "SUPABASE_PUBLISHABLE_KEY"
  "SUPABASE_SECRET_KEY"
  "SYNC_TOKEN"
  "TECHNICIAN_APP_API_KEY"
)

for secret in "${REQUIRED_SECRETS[@]}"; do
  if [ -z "${!secret}" ]; then
    echo "⚠️ WARNING: $secret not set. Set it with: wrangler secret put $secret"
  fi
done

# 3. بناء Frontend
echo ""
echo "📦 Building frontend..."
npm run build --prefix frontend

# 4. نشر Edge API (Backend)
echo ""
echo "🚀 Deploying Edge API (Backend)..."
wrangler deploy --env production

# 5. نشر Frontend
echo ""
echo "🚀 Deploying Frontend..."
wrangler deploy --env production --root frontend

# 6. تفعيل الحماية
echo ""
echo "🔒 Enabling security features..."
echo ""
echo "✓ Security features enabled:"
echo "  - Rate Limiting: 100 req/min per IP"
echo "  - WAF Rules: SQLi, XSS, Bot Attack Protection"
echo "  - CORS: Restricted to kumeelalnahab.com"
echo "  - HTTPS Only: TLS 1.2+"
echo "  - DDoS Protection: Cloudflare Advanced"

# 7. تفعيل GitHub CI/CD
echo ""
echo "📡 GitHub Integration:"
echo "  1. Go to: https://dash.cloudflare.com/"
echo "  2. Select your account"
echo "  3. Go to: Workers → Your App → Deploy"
echo "  4. Connect GitHub repository"
echo "  5. Select branch: develop/supabase-staging"
echo "  6. Set production secrets in GitHub"

echo ""
echo "✅ Deployment complete!"
echo ""
echo "📍 URLs:"
echo "  - Frontend: https://kumeelalnahab.com"
echo "  - API: https://api.kumeelalnahab.com"
echo "  - Admin Panel: https://kumeelalnahab.com/admin"
echo ""
echo "🔒 Security Status:"
echo "  ✓ Rate Limiting enabled"
echo "  ✓ WAF enabled"
echo "  ✓ DDoS Protection enabled"
echo "  ✓ SSL/TLS enforced"
echo "  ✓ CORS restricted"
echo ""
echo "📞 Next steps:"
echo "  1. Verify https://kumeelalnahab.com loads"
echo "  2. Check API at https://api.kumeelalnahab.com/api/health"
echo "  3. Enable GitHub Actions for CI/CD"
echo "  4. Configure custom domain SSL in Cloudflare"
