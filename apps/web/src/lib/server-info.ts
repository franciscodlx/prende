import { createContext, useContext } from 'react';
import type { ServerInfo } from '../api';

export const ServerInfoContext = createContext<ServerInfo | null>(null);
export const useServerInfo = (): ServerInfo | null => useContext(ServerInfoContext);
