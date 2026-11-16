import React, { act } from 'react';
import {createRoot} from 'react-dom/client';
import Page from './WhatsAppTriagePage';
import {operationsService} from '../services/api';
import {useAuth} from '../context/AuthContext';
jest.mock('../context/AuthContext',()=>({useAuth:jest.fn()}));
jest.mock('../services/api',()=>({operationsService:{listWhatsAppUnlinked:jest.fn(),listWhatsAppLinked:jest.fn(),linkWhatsAppMessage:jest.fn()}}));
global.IS_REACT_ACT_ENVIRONMENT=true;
test.each(['technician','customer_service','customer'])('denies triage reads for %s',async(role)=>{
  useAuth.mockReturnValue({user:{role}}); const node=document.createElement('div');const root=createRoot(node);
  await act(async()=>root.render(<Page/>));
  expect(operationsService.listWhatsAppUnlinked).not.toHaveBeenCalled();
  expect(node.textContent).not.toContain('private inbound');await act(async()=>root.unmount());
});
test('shows optimistic-version conflict and preserves the message for review',async()=>{
  useAuth.mockReturnValue({user:{role:'operations_manager'}});
  operationsService.listWhatsAppUnlinked.mockResolvedValue({data:{messages:[{id:'m1',body:'private inbound',version:2}],nextCursor:null}});
  operationsService.linkWhatsAppMessage.mockRejectedValue({response:{status:409}});
  Object.defineProperty(global,'crypto',{configurable:true,value:require('crypto').webcrypto});
  const node=document.createElement('div');const root=createRoot(node);await act(async()=>root.render(<Page/>));
  const inputs=node.querySelectorAll('input');
  const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
  await act(async()=>{setter.call(inputs[0],'18');inputs[0].dispatchEvent(new Event('input',{bubbles:true}));setter.call(inputs[1],'correct order');inputs[1].dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>node.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  expect(node.querySelector('[role="alert"]').textContent).toContain('تعارض');
  expect(node.textContent).toContain('private inbound');await act(async()=>root.unmount());
});
