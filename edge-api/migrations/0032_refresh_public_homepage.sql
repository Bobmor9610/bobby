INSERT INTO footer_settings (
  id,
  about_text,
  useful_links_json,
  customer_service_links_json,
  social_links_json,
  copyright_text,
  updated_at
)
VALUES (
  1,
  'خدمة عملاء احترافية لتنظيم التواصل والمتابعة والتحكم في البرامج المربوطة بهدوء ووضوح.',
  '[{"label":"Home","url":"/"},{"label":"Login","url":"/login"}]',
  '[{"label":"Support","url":"tel:0558232644"},{"label":"WhatsApp","url":"https://wa.me/966558232644"},{"label":"Call us","url":"tel:0558232644"}]',
  '[{"platform":"whatsapp","url":"https://wa.me/966558232644"}]',
  '© 2026 Professional Customer Care',
  CURRENT_TIMESTAMP
)
ON CONFLICT(id) DO UPDATE SET
  about_text = excluded.about_text,
  useful_links_json = excluded.useful_links_json,
  customer_service_links_json = excluded.customer_service_links_json,
  social_links_json = excluded.social_links_json,
  copyright_text = excluded.copyright_text,
  updated_at = CURRENT_TIMESTAMP;

INSERT INTO home_settings (
  id,
  hero_kicker,
  hero_title,
  hero_subtitle,
  primary_button_text,
  primary_button_url,
  secondary_button_text,
  secondary_button_url,
  stats_json,
  updated_at
)
VALUES (
  1,
  'خدمة عملاء احترافية',
  'خدمة عملاء احترافية تنمو مع كل تجربة',
  'Live Learn Grow | Dream Plan Do | Progress over perfection',
  'ابدأ التواصل',
  '#contact',
  'تواصل عبر واتساب',
  'https://wa.me/966558232644',
  '{"contentVersion":3,"heroNote":"نحوّل المتابعة اليومية إلى تجربة هادئة وواضحة: نفهم احتياج العميل، نرتب الأولويات، وننفذ الخطوة التالية بثقة.","heroHighlights":["Live Learn Grow","Dream Plan Do","Progress over perfection"],"stats":[{"value":"Live","label":"حضور يومي قريب من العميل"},{"value":"Learn","label":"تعلم مستمر من كل محادثة"},{"value":"Grow","label":"تحسين واضح في التجربة"}],"aboutTitle":"من نحن","aboutText":"نحن مساحة خدمة عملاء احترافية تجمع الهدوء، التنظيم، والمتابعة الدقيقة. هدفنا أن يشعر العميل أن طلبه مفهوم، وأن الفريق يعرف الخطوة التالية دون ارتباك.","servicesTitle":"ما نقدمه","services":["استقبال وتنظيم طلبات العملاء","متابعة الحالات من البداية إلى الإغلاق","توحيد التواصل بين الإدارة ومدير العمليات","إدارة البرامج والأجهزة المربوطة","تقارير واضحة للتقدم اليومي","تحسين مستمر للتجربة"],"featuresTitle":"منهجيتنا","features":["Live • Learn • Grow","Dream • Plan • Do","Progress over perfection","وضوح في المتابعة","تحكم موحد"],"galleryTitle":"هوية ملهمة للعمل الهادئ","galleryImages":[],"testimonialsTitle":"رسائلنا","testimonials":["كل محادثة فرصة للتعلم والنمو.","التقدم المستمر أهم من انتظار الكمال."],"contactTitle":"تواصل معنا","phone":"0558232644","whatsappNumber":"0558232644","coverageText":"خدمة رقمية وتنظيم تشغيلي","hoursText":"متابعة مرنة حسب احتياج العمل"}',
  CURRENT_TIMESTAMP
)
ON CONFLICT(id) DO UPDATE SET
  hero_kicker = excluded.hero_kicker,
  hero_title = excluded.hero_title,
  hero_subtitle = excluded.hero_subtitle,
  primary_button_text = excluded.primary_button_text,
  primary_button_url = excluded.primary_button_url,
  secondary_button_text = excluded.secondary_button_text,
  secondary_button_url = excluded.secondary_button_url,
  stats_json = excluded.stats_json,
  updated_at = CURRENT_TIMESTAMP;
