/** The PV connection for a preview: everything is read as usual, and `onPut` is told instead of writing. */
export const readOnlyClient = (client, onPut = () => {}) => client && new Proxy(client, {
  get(target, key) {
    if (key === 'put') return (pv, value) => { onPut(pv, value); };
    const value = target[key];
    return typeof value === 'function' ? value.bind(target) : value;
  },
});
