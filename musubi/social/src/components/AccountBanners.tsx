import { useAuth } from "@osn/client/solid";
import { Errored, lazy, Loading, Show } from "solid-js";

const AccountBannerStack = lazy(() => import("./AccountBannerStack"));

export function AccountBanners() {
  const { activeProfileId } = useAuth();

  return (
    <Errored fallback={null}>
      <Show when={activeProfileId()}>
        {(profileId) => (
          <Loading>
            <AccountBannerStack profileId={profileId()} />
          </Loading>
        )}
      </Show>
    </Errored>
  );
}
