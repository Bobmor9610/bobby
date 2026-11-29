/* eslint-disable no-script-url -- Security regression deliberately supplies an unsafe URL. */
import React,{act} from 'react';import {createRoot} from 'react-dom/client';
import OrderProviderHistory, { zamilScheduleNotice } from './OrderProviderHistory';
it('separates provider statuses/chat from notes and renders source text safely',()=>{
 const host=document.createElement('div');const root=createRoot(host);
 window.IS_REACT_ACT_ENVIRONMENT=true;
 act(()=>root.render(<OrderProviderHistory order={{zamilHistory:{version:1,syncedAt:'2026-11-07T01:00:00Z',statusesIncluded:true,messagesIncluded:true,statuses:[{id:'1',status:'scheduled',createdAt:'2026-11-07T01:00:00Z',actor:{name:'Operator'}}],messages:[{id:'2',message:'<script>attack()</script>',actor:{name:'Zamil'},attachments:[{url:'javascript:alert(1)'},{url:'https://api.zamilac.com/file',name:'Photo'}]}]}}}/>));
 expect(host.textContent).toContain('سجل الزامل');expect(host.textContent).toContain('مجدول');expect(host.textContent).toContain('<script>attack()</script>');
 expect(host.querySelector('script')).toBeNull();expect(host.querySelectorAll('a')).toHaveLength(1);
 act(()=>root.unmount());
});

// Owner decision 2026-11-12: Zamil's appointment is authoritative; the notice is visible outside the collapsed history.
it('shows an applied Zamil date change above the collapsed history and asks for assignment review',()=>{
 const host=document.createElement('div');const root=createRoot(host);window.IS_REACT_ACT_ENVIRONMENT=true;
 const review={code:'SOURCE_SCHEDULE_CHANGED',proposedDate:'2026-11-12',localDate:'2026-11-08',assignmentReview:true};
 act(()=>root.render(<OrderProviderHistory lang="en" order={{status:'scheduled',zamilHistory:{version:1,statuses:[],messages:[],review}}} />));
 const notice=host.querySelector('[data-zamil-schedule-review="SOURCE_SCHEDULE_CHANGED"]');
 expect(notice).not.toBeNull();expect(notice.closest('details')).toBeNull();
 expect(notice.textContent).toContain('2026-11-12');expect(notice.textContent).toContain("Zamil's date is authoritative");expect(notice.textContent).toContain('Review the assignment');
 expect(host.textContent).not.toContain('local planning was retained');
 act(()=>root.unmount());
});
it('words each schedule review case truthfully',()=>{
 expect(zamilScheduleNotice({code:'SOURCE_SCHEDULE_CHANGED',proposedDate:'2026-11-10',localDate:'2026-11-08',assignmentReview:false},'pending','en')).not.toContain('assignment');
 expect(zamilScheduleNotice({code:'SOURCE_SCHEDULE_DIFFERS',proposedDate:'2026-11-15',localDate:'2026-11-08'},'completed','en')).toContain('closed and was not re-dated');
 expect(zamilScheduleNotice({code:'SOURCE_SCHEDULE_DIFFERS',proposedDate:'',localDate:'2026-11-08'},'scheduled','en')).toContain('no usable date');
 expect(zamilScheduleNotice({code:'SOURCE_SCHEDULE_CHANGED',proposedDate:'2026-11-12',localDate:'2026-11-08',assignmentReview:true},'scheduled','ar')).toContain('موعد الزامل هو المعتمد');
 expect(zamilScheduleNotice(undefined,'scheduled','en')).toBe('');
});
