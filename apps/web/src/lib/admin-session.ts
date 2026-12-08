import { createContext, useContext } from 'react';

/** Permite a cualquier pantalla del operador devolver a la persona a la entrada si el token es rechazado. */
export const AdminSessionContext = createContext<{ reject: () => void }>({ reject: () => undefined });
export const useAdminSession = () => useContext(AdminSessionContext);
