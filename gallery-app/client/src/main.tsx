import React from 'react'
import { createRoot } from 'react-dom/client'
import { ApolloClient, InMemoryCache, ApolloProvider, createHttpLink, from } from '@apollo/client'
import { setContext } from '@apollo/client/link/context'
import { onError } from '@apollo/client/link/error'
import App from './App'
import { GRAPHQL_URL, clearToken, getToken } from './auth'
import './styles.css'

const httpLink = createHttpLink({ uri: GRAPHQL_URL })

const authLink = setContext((_, { headers }) => {
  const token = getToken()
  return { headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } }
})

// An expired or revoked session: forget the token so the UI falls back to signed-out.
const errorLink = onError(({ graphQLErrors }) => {
  if (graphQLErrors?.some((e) => e.extensions?.code === 'UNAUTHENTICATED') && getToken()) {
    clearToken()
    client.resetStore().catch(() => {})
  }
})

const client = new ApolloClient({
  link: from([errorLink, authLink, httpLink]),
  cache: new InMemoryCache(),
})

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ApolloProvider client={client}>
      <App />
    </ApolloProvider>
  </React.StrictMode>
)
