/** Types of the stylesheet imports scripts/css-modules.ts compiles. */
declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

