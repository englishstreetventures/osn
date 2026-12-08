import { useAuth } from "@osn/client/solid";
import { ErrorBoundary, lazy, Show, Suspense } from "solid-js";

const AccountBannerStack = lazy(() => import("./AccountBannerStack"));

export function AccountBanners() {
  const { activeProfileId } = useAuth();

  return (
    <ErrorBoundary fallback={null}>
      <Show when={activeProfileId()}>
        {(profileId) => (
          <Suspense>
            <AccountBannerStack profileId={profileId()} />
          </Suspense>
        )}
      </Show>
    </ErrorBoundary>
  );
}
