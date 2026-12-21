import type { NavigationState } from '../react-navigation/native';

export function findStateByKey(root: NavigationState, key: string): NavigationState | undefined {
  if (root.key === key) {
    return root;
  }
  for (const route of root.routes) {
    if (route.state?.stale === false) {
      const state = findStateByKey(route.state, key);
      if (state) {
        return state;
      }
    }
  }
  return undefined;
}

export function resetNavigatorState(
  state: NavigationState,
  routerType: string | undefined
): NavigationState {
  const focusedRoute = state.routes[state.index];
  return {
    stale: state.stale,
    key: state.key,
    routeKeySeq: state.routeKeySeq,
    type: routerType,
    routeNames: state.routeNames,
    routes: focusedRoute ? [focusedRoute] : [],
    index: focusedRoute ? 0 : -1,
  };
}

export function visitRoutes(
  state: NavigationState,
  excludePreloaded: boolean,
  visit: (routeKey: string) => void
) {
  const routes = excludePreloaded
    ? state.routes.filter((route) => !route.isPreloaded)
    : state.routes;
  for (let index = routes.length - 1; index >= 0; index--) {
    const route = routes[index]!;
    if (route.state?.stale === false) {
      visitRoutes(route.state, excludePreloaded, visit);
    }
    visit(route.key);
  }
}
