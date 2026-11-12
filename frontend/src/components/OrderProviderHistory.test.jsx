/* eslint-disable no-script-url -- Security regression deliberately supplies an unsafe URL. */
import React,{act} from 'react';import {createRoot} from 'react-dom/client';
import OrderProviderHistory from './OrderProviderHistory';
it('separates provider statuses/chat from notes and renders source text safely',()=>{
 const host=document.createElement('div');const root=createRoot(host);
 window.IS_REACT_ACT_ENVIRONMENT=true;
 act(()=>root.render(<OrderProviderHistory order={{zamilHistory:{version:1,syncedAt:'2026-11-07T01:00:00Z',statusesIncluded:true,messagesIncluded:true,statuses:[{id:'1',status:'scheduled',createdAt:'2026-11-07T01:00:00Z',actor:{name:'Operator'}}],messages:[{id:'2',message:'<script>attack()</script>',actor:{name:'Zamil'},attachments:[{url:'javascript:alert(1)'},{url:'https://api.zamilac.com/file',name:'Photo'}]}]}}}/>));
 expect(host.textContent).toContain('سجل الزامل');expect(host.textContent).toContain('مجدول');expect(host.textContent).toContain('<script>attack()</script>');
 expect(host.querySelector('script')).toBeNull();expect(host.querySelectorAll('a')).toHaveLength(1);
 act(()=>root.unmount());
});
