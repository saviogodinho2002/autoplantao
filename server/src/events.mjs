// Barramento de eventos compartilhado: "status", "proposal", "groups".
import { EventEmitter } from "node:events";

export const events = new EventEmitter();
events.setMaxListeners(0);
