'use client';

import { use, useInsertionEffect, useRef } from 'react';

import { findFocusedRoute } from '../fork/findFocusedRoute';
import { getRouteInfoFromState } from '../global-state/getRouteInfoFromState';
import type { RedirectAttempt } from '../global-state/routingQueue';
import { useRouterActions } from '../global-state/useRouterActions';
import { RootNavigationStateContext } from '../react-navigation/core/RootNavigationStateContext';
import { useNavigation } from '../react-navigation/core/useNavigation';
import type { Href } from '../types';
import { useFocusEffect } from '../useFocusEffect';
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
  const pathname = typeof href === 'string' ? href : href.pathname;
  const rootState = pathname?.startsWith('.') ? use(RootNavigationStateContext) : undefined;
  // Effect replay must reuse the attempt even before a queued navigation commits.
  const attempt = useRef<
    | (RedirectAttempt & {
        href: string;
        relativeToDirectory: boolean;
        withAnchor: boolean;
        sourceKey?: string;
        resolvedHref?: string;
      })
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
      // The router handles these two paths as back actions.
      const sourceKey =
        rootState && path !== '..' && path !== '../' ? findFocusedRoute(rootState)?.key : undefined;
      const resolvedHref = sourceKey
        ? resolveHrefStringWithSegments(path, getRouteInfoFromState(rootState), {
            relativeToDirectory,
          })
        : undefined;
      if (
        attempt.current?.href !== path ||
        attempt.current.relativeToDirectory !== relativeToDirectory ||
        attempt.current.withAnchor !== withAnchor ||
        // A layout can stay focused after its redirect replaces the leaf screen.
        (sourceKey !== undefined &&
          attempt.current.sourceKey === sourceKey &&
          attempt.current.resolvedHref !== resolvedHref &&
          // A render can replay the effect before the previous action is reported.
          attempt.current.isPendingOrComplete())
      ) {
        let status: 'pending' | 'complete' | undefined;
        const startOpen = () => {
          status = 'pending';
          return (succeeded: boolean) => {
            status = succeeded ? 'complete' : undefined;
          };
        };
        const nextAttempt: NonNullable<typeof attempt.current> = {
          href: path,
          relativeToDirectory,
          withAnchor,
          sourceKey,
          resolvedHref,
          isPendingOrComplete: () => status !== undefined,
          complete: (state) => {
            status = 'complete';
            // A replace can update params on the same screen, for example in tabs.
            if (
              state &&
              nextAttempt.sourceKey !== undefined &&
              findFocusedRoute(state)?.key === nextAttempt.sourceKey
            ) {
              nextAttempt.resolvedHref = resolveHrefStringWithSegments(
                path,
                getRouteInfoFromState(state),
                { relativeToDirectory }
              );
            }
          },
          startOpen,
          trackOpen: (opening) => {
            const finishOpen = startOpen();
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
        };
        attempt.current = nextAttempt;
      }
      if (!attempt.current.isPendingOrComplete()) {
        if (attempt.current.sourceKey === sourceKey) {
          attempt.current.resolvedHref = resolvedHref;
        }
        linkTo(path, { event: 'REPLACE', relativeToDirectory, withAnchor }, attempt.current);
      }
    } catch (error) {
      console.error(error);
    }
  });
  return null;
}
