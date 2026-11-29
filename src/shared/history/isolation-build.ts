/** electron-vite 三段统一注入的 W2 隔离构建开关；缺省为常规构建。 */
declare const __SYNAPSE_HISTORY_ISOLATION__: boolean | undefined

export const HISTORY_ISOLATION_BUILD =
  typeof __SYNAPSE_HISTORY_ISOLATION__ === 'boolean' && __SYNAPSE_HISTORY_ISOLATION__
