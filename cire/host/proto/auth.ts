import { answer } from "./data";

const authFetch = async (input: string, init?: RequestInit) => answer(String(input), init);
export const useAuth = () => ({ authFetch });
