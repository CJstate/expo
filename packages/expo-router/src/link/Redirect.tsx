'use client';

import { use, useInsertionEffect, useRef } from 'react';

import { findFocusedRoute } from '../fork/findFocusedRoute';
import { resolveRedirects } from '../getRoutesRedirects';
import { getRouteInfoFromState } from '../global-state/getRouteInfoFromState';
import { RouterConfigContext } from '../global-state/routerConfigContext';
import type { RedirectAttempt } from '../global-state/routingQueue';
import type { LinkToOptions, StoreRedirects } from '../global-state/types';
import { useRouterActions } from '../global-state/useRouterActions';
import {
  BrowserHistoryEntryIdContext,
  RootNavigationStateContext,
} from '../react-navigation/core/RootNavigationStateContext';
import { useNavigation } from '../react-navigation/core/useNavigation';
import type { NavigationState } from '../react-navigation/routers';
import type { Href } from '../types';
import { useFocusEffect } from '../useFocusEffect';
import { shouldLinkExternally } from '../utils/url';
import { resolveHref, resolveHrefStringWithSegments } from './href';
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

type RelativeDestination = {
  href: string;
  routeIdentity?: string;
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
  // Effect replay must reuse the attempt even before a queued navigation commits.
  const attempt = useRef<
    | {
        readonly href: string;
        readonly relativeToDirectory: boolean;
        readonly withAnchor: boolean;
        readonly completedRoutes?: Map<string, string>;
        readonly intent: RedirectAttempt;
        openedHref?: string;
        relative?: RelativeDestination;
      }
    | undefined
  >(undefined);

  // Activity can disconnect passive effects before blur is emitted.
  useInsertionEffect(
    () =>
      navigation.addListener('blur', () => {
        attempt.current = undefined;
      }),
    [navigation]
  );

  // A later render can retry a blocked navigation or a failed external open.
  useFocusEffect(() => {
    if (isPreview) {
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
      const previousAttempt = attempt.current;
      const openedHref = previousAttempt?.openedHref;
      // Only an open reported by the router can make navigation options irrelevant.
      const sameExternalUrl =
        openedHref !== undefined &&
        openedHref === getExternalHref(relative?.href ?? path, redirects);
      const sameConfiguration =
        previousAttempt?.href === path &&
        (sameExternalUrl ||
          (previousAttempt.relativeToDirectory === options.relativeToDirectory &&
            previousAttempt.withAnchor === options.withAnchor));
      // Route keys survive parameter updates and history restoration.
      if (
        sameConfiguration &&
        relative?.routeIdentity &&
        previousAttempt.completedRoutes?.get(relative.routeIdentity) === relative.href
      ) {
        previousAttempt.relative = relative;
        return;
      }
      const changedRelativeDestination =
        relative !== undefined &&
        (previousAttempt?.relative?.href !== relative.href ||
          (previousAttempt.completedRoutes?.size &&
            previousAttempt.relative.routeIdentity !== relative.routeIdentity));
      if (
        !sameConfiguration ||
        (!sameExternalUrl &&
          (openedHref !== undefined || changedRelativeDestination) &&
          // A render can replay the effect before the previous action is reported.
          previousAttempt.intent.isPendingOrComplete())
      ) {
        const completedRoutes =
          (sameConfiguration ? previousAttempt.completedRoutes : undefined) ??
          (isRelative ? new Map<string, string>() : undefined);
        let status: 'pending' | 'complete' | undefined;
        const startOpen = (href: string) => {
          nextAttempt.openedHref = href;
          status = 'pending';
          return (succeeded: boolean) => {
            status = succeeded ? 'complete' : undefined;
          };
        };
        const nextAttempt: NonNullable<typeof attempt.current> = {
          href: path,
          ...options,
          completedRoutes,
          relative,
          intent: {
            isPendingOrComplete: () => status !== undefined,
            complete: (state, entryId) => {
              status = 'complete';
              nextAttempt.openedHref = undefined;
              // A layout can stay focused after its own redirect changes the leaf.
              if (state && completedRoutes) {
                const destination = resolveRelativeDestination(path, options, state, entryId);
                nextAttempt.relative = destination;
                if (destination.routeIdentity) {
                  completedRoutes.set(destination.routeIdentity, destination.href);
                }
              }
            },
            startOpen,
            trackOpen: (href, opening) => {
              const finishOpen = startOpen(href);
              void opening.then(
                () => finishOpen(true),
                (error: unknown) => {
                  finishOpen(false);
                  console.error(
                    'Expo Router could not open the Redirect URL. Check that an installed app can open it and accept any system prompt.',
                    error
                  );
                }
              );
            },
          },
        };
        attempt.current = nextAttempt;
      }
      const currentAttempt = attempt.current;
      if (currentAttempt && !currentAttempt.intent.isPendingOrComplete()) {
        currentAttempt.relative = relative;
        linkTo(path, { event: 'REPLACE', ...options }, currentAttempt.intent);
      }
    } catch (error) {
      console.error(error);
    }
  });
  return null;
}

function resolveRelativeDestination(
  href: string,
  options: LinkToOptions,
  state: NavigationState,
  historyEntryId: string | undefined
): RelativeDestination {
  const key = findFocusedRoute(state)?.key;
  // A new browser entry can reuse a route key from a discarded history branch.
  return {
    href: resolveHrefStringWithSegments(href, getRouteInfoFromState(state), options),
    routeIdentity: key && (historyEntryId ? `${historyEntryId}/${key}` : key),
  };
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
