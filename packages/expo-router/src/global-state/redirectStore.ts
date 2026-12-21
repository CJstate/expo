'use client';

import { createContext } from 'react';

import { findFocusedRoute } from '../fork/findFocusedRoute';
import { resolveHrefStringWithSegments } from '../link/href';
import type { NavigationState } from '../react-navigation/routers';
import type { BrowserHistory } from './browserHistory.types';
import { getRouteInfoFromState } from './getRouteInfoFromState';
import type { RedirectAttempt } from './routingQueue';
import { visitRoutes } from './stateUtils';

type RedirectOptions = { relativeToDirectory: boolean; withAnchor: boolean };

type RelativeDestination = {
  href: string;
  routeKey: string | undefined;
  entryId: string | undefined;
};

type Opening = { type: 'external'; href: string; status: 'pending' | 'open' | 'failed' };
type Outcome = Opening | { type: 'internal'; href: string; options: RedirectOptions };

type Attempt = {
  intent: RedirectAttempt;
  relative: RelativeDestination | undefined;
  opening?: Opening;
};

type Scope = {
  href: string;
  options: RedirectOptions;
  active?: Attempt;
};

export const RedirectStoreContext = createContext<ReturnType<typeof createRedirectStore> | null>(
  null
);

/** Owns redirect outcomes for one navigation root. Only effects and event handlers write to it. */
export function createRedirectStore() {
  const scopes = new WeakMap<object, Scope>();
  // Web can restore a route key from history, so its outcomes also belong to a browser entry.
  const visits = new Map<string, { routeKey: string; outcomes: WeakMap<Scope, Outcome> }>();

  function outcomesFor(relative: RelativeDestination, create = false) {
    const { entryId, routeKey } = relative;
    if (routeKey === undefined) {
      return undefined;
    }
    const key = entryId ?? routeKey;
    const visit = visits.get(key);
    if (visit?.routeKey === routeKey) {
      return visit.outcomes;
    }
    if (create) {
      const outcomes = new WeakMap<Scope, Outcome>();
      visits.set(key, { routeKey, outcomes });
      return outcomes;
    }
    return undefined;
  }

  return {
    blur(owner: object) {
      scopes.delete(owner);
    },

    retainVisits(state: NavigationState, history: BrowserHistory | undefined) {
      if (visits.size === 0) {
        return;
      }
      const retained = new Set<string>();
      if (history) {
        for (const { id, state } of history.entries) {
          const visit = visits.get(id);
          if (visit && findFocusedRoute(state)?.key === visit.routeKey) {
            retained.add(id);
          }
        }
      } else {
        visitRoutes(state, true, (routeKey) => retained.add(routeKey));
      }
      for (const key of visits.keys()) {
        if (!retained.has(key)) {
          visits.delete(key);
        }
      }
    },

    getAttempt(
      owner: object,
      href: string,
      options: RedirectOptions,
      relative: RelativeDestination | undefined,
      externalHref: string | undefined
    ): RedirectAttempt | undefined {
      let scope = scopes.get(owner);
      if (scope?.href !== href) {
        scope = { href, options };
        scopes.set(owner, scope);
      }
      const active = scope.active;
      if (
        relative?.routeKey !== active?.relative?.routeKey ||
        relative?.entryId !== active?.relative?.entryId
      ) {
        scope.active = undefined;
      }

      const outcome = relative && outcomesFor(relative)?.get(scope);
      const opening = scope.active?.opening ?? (outcome?.type === 'external' ? outcome : undefined);
      if (opening && opening.href === externalHref && opening.status !== 'failed') {
        return undefined;
      }

      if (
        scope.options.relativeToDirectory !== options.relativeToDirectory ||
        scope.options.withAnchor !== options.withAnchor
      ) {
        scope.options = options;
        scope.active = undefined;
      }
      if (
        outcome?.type === 'internal' &&
        outcome.options === scope.options &&
        outcome.href === relative?.href
      ) {
        return undefined;
      }

      if (
        scope.active?.relative?.href !== relative?.href ||
        (opening && opening.href !== externalHref)
      ) {
        scope.active = undefined;
      }
      if (!scope.active) {
        scope.active = createAttempt(scope, relative);
      }
      const { intent } = scope.active;
      return intent.isPendingOrComplete() ? undefined : intent;
    },
  };

  function createAttempt(scope: Scope, relative: RelativeDestination | undefined): Attempt {
    const { options } = scope;
    let completed = false;
    const startOpen = (href: string) => {
      const opening: Opening = { type: 'external', href, status: 'pending' };
      attempt.opening = opening;
      if (relative?.entryId !== undefined) {
        outcomesFor(relative, true)?.set(scope, opening);
      }
      return (succeeded: boolean) => {
        opening.status = succeeded ? 'open' : 'failed';
      };
    };
    const attempt: Attempt = {
      relative,
      intent: {
        isPendingOrComplete: () =>
          completed || (attempt.opening !== undefined && attempt.opening.status !== 'failed'),
        complete: (state, entryId) => {
          if (completed) {
            return;
          }
          completed = true;
          if (state && relative) {
            // A layout may stay focused on the resulting route after its redirect commits.
            const destination = resolveRelativeDestination(scope.href, options, state, entryId);
            outcomesFor(destination, true)?.set(scope, {
              type: 'internal',
              href: destination.href,
              options,
            });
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
    return attempt;
  }
}

export function resolveRelativeDestination(
  href: string,
  options: RedirectOptions,
  state: NavigationState,
  entryId: string | undefined
): RelativeDestination {
  return {
    href: resolveHrefStringWithSegments(href, getRouteInfoFromState(state), options),
    routeKey: findFocusedRoute(state)?.key,
    entryId,
  };
}
