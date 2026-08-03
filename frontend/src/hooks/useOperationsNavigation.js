import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createNodeRegistry } from '../utils/nodeRegistry';

const scrollNodeIntoView = (node, block = 'start') => {
  node?.scrollIntoView({ behavior: 'smooth', block });
};

export default function useOperationsNavigation({ boardFilters, hash, loading, pathname, workspaceView }) {
  const [focusedOrderId, setFocusedOrderId] = useState('');
  const orderNodesRef = useRef(createNodeRegistry());
  const sectionNodesRef = useRef(createNodeRegistry());
  const pendingFocusRef = useRef(null);

  const registerOrderNode = useCallback((orderId, node) => orderNodesRef.current.register(orderId, node), []);
  const registerSectionNode = useCallback((sectionId, node) => sectionNodesRef.current.register(sectionId, node), []);

  const scrollToOpsSection = useCallback((sectionId) => {
    const registeredNode = sectionNodesRef.current.get(sectionId);
    const legacyNode = typeof document !== 'undefined' ? document.querySelector(`[id="${String(sectionId).replace(/"/g, '\\"')}"]`) : null;
    scrollNodeIntoView(registeredNode || legacyNode);
  }, []);

  const focusOrderDetails = useCallback((order, sectionId = 'assignments') => {
    if (!order?.id) {
      scrollToOpsSection(sectionId);
      return;
    }
    setFocusedOrderId(String(order.id));
    pendingFocusRef.current = { orderId: String(order?.id || ''), sectionId };
  }, [scrollToOpsSection]);

  const handleFocusOrder = useCallback((orderId) => setFocusedOrderId(String(orderId)), []);

  useLayoutEffect(() => {
    if (loading || !pathname.endsWith('/assignments')) return;
    scrollToOpsSection('assignments');
  }, [loading, pathname, scrollToOpsSection]);

  useLayoutEffect(() => {
    if (loading || !hash) return;
    scrollToOpsSection(hash.replace(/^#/, ''));
  }, [hash, loading, scrollToOpsSection]);

  useLayoutEffect(() => {
    if (loading || !focusedOrderId) return;
    const pending = pendingFocusRef.current;
    const orderNode = orderNodesRef.current.get(focusedOrderId);
    if (orderNode) {
      scrollNodeIntoView(orderNode, 'center');
      orderNode.focus?.({ preventScroll: true });
      pendingFocusRef.current = null;
    } else if (pending?.sectionId) {
      scrollToOpsSection(pending.sectionId);
    }
  }, [boardFilters, focusedOrderId, loading, scrollToOpsSection, workspaceView]);

  return { focusOrderDetails, focusedOrderId, handleFocusOrder, registerOrderNode, registerSectionNode, scrollToOpsSection };
}
