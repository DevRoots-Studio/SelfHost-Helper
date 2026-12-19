// First: the clock and the bridge must be in place before any client module loads.
import "./mock/environment";
import "./styles.css";
import "./fonts";
import { registerRoot } from "remotion";
import { Root } from "./root";

registerRoot(Root);
