import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { readStorage, writeStorage } from '../lib/storage';

const LangContext = createContext();

const translations = {
  en: {
    brand: 'Professional Customer Care',
    home: 'Home',
    orders: 'Board',
    dashboard: 'Dashboard',
    operationsDay: 'Operations day',
    weeklyTasks: 'Weekly tasks',
    monthlyTasks: 'Monthly tasks',
    login: 'Login',
    register: 'Register',
    logout: 'Logout',
    heroTitle: 'Professional customer care with calm, clear control.',
    heroSubtitle: 'Live Learn Grow, Dream Plan Do, and keep progress moving with one focused workspace.',
    browse: 'Open dashboard',
    getStarted: 'Sign in',
    featured: 'Customer care workspace',
  },
  ar: {
    brand: 'خدمة عملاء احترافية',
    home: 'الرئيسية',
    orders: 'اللوحة',
    dashboard: 'لوحة الطلبات',
    operationsDay: 'يوم التشغيل',
    weeklyTasks: 'المهام الأسبوعية',
    monthlyTasks: 'المهام الشهرية',
    login: 'تسجيل الدخول',
    register: 'إنشاء حساب',
    logout: 'تسجيل الخروج',
    heroTitle: 'خدمة عملاء احترافية بهدوء ووضوح وتحكم كامل.',
    heroSubtitle: 'Live Learn Grow و Dream Plan Do مع متابعة التقدم خطوة بخطوة.',
    browse: 'فتح اللوحة',
    getStarted: 'تسجيل الدخول',
    featured: 'مساحة خدمة العملاء',
  },
};

export const LangProvider = ({ children }) => {
  const [lang, setLang] = useState(() => readStorage('lang') || 'ar');

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }

    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  const toggleLang = useCallback(() => {
    const next = lang === 'en' ? 'ar' : 'en';
    setLang(next);
    writeStorage('lang', next);
  }, [lang]);

  const value = useMemo(
    () => ({
      lang,
      isRTL: lang === 'ar',
      toggleLang,
      t: (key) => translations[lang]?.[key] || key,
    }),
    [lang, toggleLang]
  );

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
};

export const useLang = () => {
  const context = useContext(LangContext);
  if (!context) {
    throw new Error('useLang must be used within LangProvider');
  }
  return context;
};
