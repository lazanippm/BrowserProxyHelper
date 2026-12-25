// Let tsc and typescript-eslint resolve .vue imports. vue-tsc uses the component types directly.
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent;
  export default component;
}
