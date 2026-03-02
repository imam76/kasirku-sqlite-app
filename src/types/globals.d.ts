declare module 'sql.js' {
  const init: (cfg?: unknown) => Promise<unknown>
  export default init
}
declare module '*.wasm?url' {
  const url: string
  export default url
}
