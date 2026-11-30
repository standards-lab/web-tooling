import { after } from "node:test";

import { useDejaVu } from "@standards-lab/web-tooling/fonts.js";
import { fontsLinuxOnly } from "../support/platform.ts";
import { fontSuite } from "./fonts-suite.ts";

if (!fontsLinuxOnly) after(useDejaVu());
fontSuite("DejaVu");
