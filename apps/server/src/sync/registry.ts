import { shuttleCommands } from '../domain/shuttle';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...shuttleCommands,
};
