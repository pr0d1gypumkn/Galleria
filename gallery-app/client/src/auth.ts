import { gql, useQuery } from '@apollo/client'

const TOKEN_KEY = 'galleria.token'

export const GRAPHQL_URL: string = import.meta.env.VITE_API_URL || 'http://localhost:4000/graphql'
export const API_ORIGIN = new URL(GRAPHQL_URL).origin

export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}
export const setToken = (token: string) => localStorage.setItem(TOKEN_KEY, token)
export const clearToken = () => localStorage.removeItem(TOKEN_KEY)

export const ME = gql`
  query Me {
    me {
      email
      isPhotographer
    }
  }
`

export type Viewer = { email: string; isPhotographer: boolean }

export function useViewer() {
  const { data, loading } = useQuery<{ me: Viewer | null }>(ME)
  return { viewer: data?.me ?? null, loading }
}
