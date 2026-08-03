import { createNodeRegistry } from './nodeRegistry';

describe('node registry', () => {
  it('registers, replaces, and removes nodes by normalized key', () => {
    const registry = createNodeRegistry();
    const firstNode = { id: 'first' };
    const replacement = { id: 'replacement' };

    registry.register(42, firstNode);
    expect(registry.get('42')).toBe(firstNode);
    registry.register('42', replacement);
    expect(registry.get(42)).toBe(replacement);
    expect(registry.size()).toBe(1);
    registry.register(42, null);
    expect(registry.get(42)).toBeNull();
    expect(registry.size()).toBe(0);
  });
});
