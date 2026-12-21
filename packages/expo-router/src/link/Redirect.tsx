'use client';

import { use, useInsertionEffect, useState } from 'react';

import { resolveRedirects } from '../getRoutesRedirects';
import { RedirectStoreContext, resolveRelativeDestination } from '../global-state/redirectStore';
import { RouterConfigContext } from '../global-state/routerConfigContext';
import type { StoreRedirects } from '../global-state/types';
import { useRouterActions } from '../global-state/useRouterActions';
import {
  BrowserHistoryEntryIdContext,
  RootNavigationStateContext,
} from '../react-navigation/core/RootNavigationStateContext';
import { useNavigation } from '../react-navigation/core/useNavigation';
import type { Href } from '../types';
import { useFocusEffect } from '../useFocusEffect';
import { shouldLinkExternally } from '../utils/url';
import { resolveHref } from './href';
import { useIsPreview } from './preview/PreviewRouteContext';

export type RedirectProps = {
  /**
   * The path of the route to navigate to. It can either be:
   * - **string**: A full path like `/profile/settings` or a relative path like `../settings`.
   * - **object**: An object with a `pathname` and optional `params`. The `pathname` can be
   * a full path like `/profile/settings` or a relative path like `../settings`. The
   * params can be an object of key-value pairs.
   *
   * @example
   * ```tsx Dynamic
   * import { Redirect } from 'expo-router';
   *
   * export default function RedirectToAbout() {
   *  return (
   *    <Redirect href="/about" />
   *  );
   *}
   * ```
   */
  href: Href;

  /**
   * Relative URL references are either relative to the directory or the document.
   * By default, relative paths are relative to the document.
   *
   * @see [Resolving relative references in Mozilla's documentation](https://developer.mozilla.org/en-US/docs/Web/API/URL_API/Resolving_relative_references).
   */
  relativeToDirectory?: boolean;

  /**
   * Replaces the initial screen with the current route.
   */
  withAnchor?: boolean;
};

/**
 * Redirects to the `href` as soon as the component is mounted.
 *
 * @example
 * ```tsx
 * import { View, Text } from 'react-native';
 * import { Redirect } from 'expo-router';
 *
 * export default function Page() {
 *  const { user } = useAuth();
 *
 *  if (!user) {
 *    return <Redirect href="/login" />;
 *  }
 *
 *  return (
 *    <View>
 *      <Text>Welcome Back!</Text>
 *    </View>
 *  );
 * }
 * ```
 */
export function Redirect({ href, relativeToDirectory = false, withAnchor = false }: RedirectProps) {
  const { linkTo } = useRouterActions();
  const navigation = useNavigation();
  const isPreview = useIsPreview();
  const redirects = use(RouterConfigContext)?.redirects;
  const pathname = typeof href === 'string' ? href : href.pathname;
  const rootState = pathname?.startsWith('.') ? use(RootNavigationStateContext) : undefined;
  const historyEntryId = rootState && use(BrowserHistoryEntryIdContext);
  const store = use(RedirectStoreContext);
  const [owner] = useState(() => ({}));

  // Activity can disconnect passive effects before blur is emitted.
  useInsertionEffect(
    () => navigation.addListener('blur', () => store?.blur(owner)),
    [navigation, owner, store]
  );

  // A later render can retry a blocked navigation or a failed external open.
  useFocusEffect(() => {
    if (isPreview || !store) {
      return;
    }

    try {
      const path = resolveHref(href);
      const isExternal = shouldLinkExternally(path);
      const options = {
        relativeToDirectory: !isExternal && relativeToDirectory,
        withAnchor: !isExternal && withAnchor,
      };
      // The router handles these two paths as back actions.
      const isRelative = path.startsWith('.') && path !== '..' && path !== '../';
      const relative =
        isRelative && rootState
          ? resolveRelativeDestination(path, options, rootState, historyEntryId)
          : undefined;
      const attempt = store.getAttempt(
        owner,
        path,
        options,
        relative,
        getExternalHref(relative?.href ?? path, redirects)
      );
      if (attempt) {
        linkTo(path, { event: 'REPLACE', ...options }, attempt);
      }
    } catch (error) {
      console.error(error);
    }
  });
  return null;
}

function getExternalHref(href: string, redirects: StoreRedirects[] | undefined) {
  if (shouldLinkExternally(href)) {
    return href.startsWith('//') && process.env.EXPO_OS !== 'web' ? `https:${href}` : href;
  }
  if (href === '..' || href === '../') {
    return undefined;
  }
  try {
    const resolved = resolveRedirects(href, redirects);
    if (typeof resolved !== 'string') {
      return resolved.externalHref;
    }
  } catch {
    // Let the navigation reducer report alias resolution errors.
  }
  return undefined;
}
