declare const __APP_BUILD_VERSION__: string | undefined;

export const BASE_APP_VERSION = '1.8.3';
export const APP_VERSION: string =
  typeof __APP_BUILD_VERSION__ !== 'undefined' && __APP_BUILD_VERSION__
    ? __APP_BUILD_VERSION__
    : BASE_APP_VERSION;
export const APP_RELEASE_DATE = '20/12/2026';
