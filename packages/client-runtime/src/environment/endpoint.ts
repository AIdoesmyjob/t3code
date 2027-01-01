import { readPlainHttpUrl } from "@t3tools/shared/url";

export * from "@t3tools/shared/advertisedEndpoint";

import { urlUnderBase } from "@t3tools/shared/basePath";

const PLAIN_PATHNAME = /^(?:\/(?!\.)[\w.-]+)+$/;

export const environmentEndpointUrl = (httpBaseUrl: string, pathname: string): string => {
  const plain = PLAIN_PATHNAME.test(pathname) ? readPlainHttpUrl(httpBaseUrl) : null;
  if (plain !== null && (httpBaseUrl === plain.origin || httpBaseUrl === plain.origin + "/")) {
    return `${plain.origin}${pathname}`;
  }
  return urlUnderBase(httpBaseUrl, pathname).toString();
};
