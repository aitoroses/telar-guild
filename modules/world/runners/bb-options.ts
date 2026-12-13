import type { Effort } from "../../config/index.ts";
import { BB_DEFAULT_BIN } from "./bb-cli.ts";

export interface BbOptions {
  readonly bin?: string | undefined;
  readonly project?: string | undefined;
  readonly parentThread?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: Effort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
}

export const bbBin = (options: BbOptions): string => options.bin ?? BB_DEFAULT_BIN;
