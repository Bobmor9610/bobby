export const createNodeRegistry = () => {
  const nodes = new Map();
  return {
    get: (key) => nodes.get(String(key)) || null,
    register(key, node) {
      const normalizedKey = String(key);
      if (node) nodes.set(normalizedKey, node);
      else nodes.delete(normalizedKey);
    },
    size: () => nodes.size,
  };
};
