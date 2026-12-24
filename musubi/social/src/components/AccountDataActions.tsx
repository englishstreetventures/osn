import { describeAuthError } from "@osn/client";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";

import { statusOf } from "../lib/account-deletion";
import { accountClient } from "../lib/authClients";
import { saveFile } from "../lib/save-file";
import { createStepUp } from "../lib/step-up";

/** The file name the download takes when the server's cannot be read. */
export const EXPORT_FILE_NAME = "musubi-account-export.ndjson";

const DOWNLOAD_LIMIT = "You can download your data once a day. Try again tomorrow.";
const LINK_LIMIT = "You can ask for three links a day. Try again tomorrow.";

export interface AccountData {
  /** Steps up for `account_export`, downloads the account's data and saves it. */
  download: () => Promise<void>;
  /** Emails the account's own address a link to the download. */
  sendLink: () => Promise<void>;
  downloading: () => boolean;
  sending: () => boolean;
  /** Why the last download or link failed, as a line to show above the buttons; `null` when neither has. */
  failure: () => string | null;
  /** Takes the line away, for another action on the same screen. */
  clearFailure: () => void;
  /** The step-up sheet the download opens; mount it once in the screen. */
  Sheet: () => JSX.Element;
}

/**
 * The two ways to take a copy of the account's data: download it now, after
 * a step-up, or have a link to the download emailed to the account's own
 * address. The email carries the link, never the data. Each says it went in a
 * toast; a refusal is `failure()`, a line the screen draws above its buttons:
 * a limit reached says when to try again, anything else what failed and the
 * copy map's sentence. Either press clears the line first.
 */
export function createAccountData(): AccountData {
  const stepUp = createStepUp();
  const [downloading, setDownloading] = createSignal(false);
  const [sending, setSending] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);

  async function download() {
    if (downloading() || stepUp.open()) return;
    setFailure(null);
    const token = await stepUp.ask({
      purpose: "account_export",
      reason: "To download your data, confirm it's you.",
    });
    if (token === null) return;
    setDownloading(true);
    try {
      const file = await accountClient.exportAccount({ stepUpToken: token });
      const name = file.fileName ?? EXPORT_FILE_NAME;
      saveFile(file.blob, name);
      toast.success(`Downloaded ${name}`);
    } catch (err) {
      setFailure(
        statusOf(err) === 429
          ? DOWNLOAD_LIMIT
          : `Couldn't download your data. ${describeAuthError(err)}`,
      );
    } finally {
      setDownloading(false);
    }
  }

  stepUp.resume("account_export", () => void download());

  async function sendLink() {
    if (sending()) return;
    setFailure(null);
    setSending(true);
    try {
      await accountClient.sendDataLink();
      toast.success("Check your email for a link to download your data.");
    } catch (err) {
      setFailure(
        statusOf(err) === 429 ? LINK_LIMIT : `Couldn't send the link. ${describeAuthError(err)}`,
      );
    } finally {
      setSending(false);
    }
  }

  return {
    download,
    sendLink,
    downloading,
    sending,
    failure,
    clearFailure: () => setFailure(null),
    Sheet: stepUp.Sheet,
  };
}

/**
 * "Download my data" and "Send me a link", side by side, wrapping on a narrow
 * screen, with either's refusal as a line above them. Each is busy while its
 * own call runs and leaves the other alone.
 */
export function AccountDataActions() {
  const data = createAccountData();
  return (
    <div class="flex flex-col gap-3">
      <Show when={data.failure()}>
        {(line) => (
          <Notice tone="danger" size="inline" alert>
            {line()}
          </Notice>
        )}
      </Show>
      <div class="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          class="max-md:h-10"
          busy={data.downloading()}
          onClick={() => void data.download()}
        >
          {data.downloading() ? "Downloading…" : "Download my data"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          class="max-md:h-10"
          busy={data.sending()}
          onClick={() => void data.sendLink()}
        >
          {data.sending() ? "Sending…" : "Send me a link"}
        </Button>
        <data.Sheet />
      </div>
    </div>
  );
}
