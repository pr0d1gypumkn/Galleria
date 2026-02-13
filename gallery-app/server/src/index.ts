import { ApolloServer, gql } from 'apollo-server'

// In-memory data stores (development only)
const users = [
  { id: 'admin', name: 'Administrator', role: 'ADMIN' },
  { id: 'c1', name: 'Client One', role: 'CUSTOMER' },
  { id: 'c2', name: 'Client Two', role: 'CUSTOMER' },
]

const photos: Array<{ id: string; title: string; src: string; assignedTo: string[] }> = [
  // 12 portfolio (public) photos - unassigned
  { id: '1', title: 'Portfolio 1', src: 'https://picsum.photos/id/1001/800/600', assignedTo: [] },
  { id: '2', title: 'Portfolio 2', src: 'https://picsum.photos/id/1002/800/600', assignedTo: [] },
  { id: '3', title: 'Portfolio 3', src: 'https://picsum.photos/id/1003/800/600', assignedTo: [] },
  { id: '4', title: 'Portfolio 4', src: 'https://picsum.photos/id/1004/800/600', assignedTo: [] },
  { id: '5', title: 'Portfolio 5', src: 'https://picsum.photos/id/1005/800/600', assignedTo: [] },
  { id: '6', title: 'Portfolio 6', src: 'https://picsum.photos/id/1006/800/600', assignedTo: [] },
  { id: '7', title: 'Portfolio 7', src: 'https://picsum.photos/id/1008/800/600', assignedTo: [] },
  { id: '8', title: 'Portfolio 8', src: 'https://picsum.photos/id/1009/800/600', assignedTo: [] },
  { id: '9', title: 'Portfolio 9', src: 'https://picsum.photos/id/1010/800/600', assignedTo: [] },
  { id: '10', title: 'Portfolio 10', src: 'https://picsum.photos/id/1012/800/600', assignedTo: [] },
  { id: '11', title: 'Portfolio 11', src: 'https://picsum.photos/id/1013/800/600', assignedTo: [] },
  { id: '12', title: 'Portfolio 12', src: 'https://picsum.photos/id/1014/800/600', assignedTo: [] },

  // 6 photos assigned to client c1
  { id: '13', title: 'Client1 - Photo 1', src: 'https://picsum.photos/id/1020/800/600', assignedTo: ['c1'] },
  { id: '14', title: 'Client1 - Photo 2', src: 'https://picsum.photos/id/1021/800/600', assignedTo: ['c1'] },
  { id: '15', title: 'Client1 - Photo 3', src: 'https://picsum.photos/id/1022/800/600', assignedTo: ['c1'] },
  { id: '16', title: 'Client1 - Photo 4', src: 'https://picsum.photos/id/1023/800/600', assignedTo: ['c1'] },
  { id: '17', title: 'Client1 - Photo 5', src: 'https://picsum.photos/id/1024/800/600', assignedTo: ['c1'] },
  { id: '18', title: 'Client1 - Photo 6', src: 'https://picsum.photos/id/1025/800/600', assignedTo: ['c1'] },

  // 6 photos assigned to client c2
  { id: '19', title: 'Client2 - Photo 1', src: 'https://picsum.photos/id/1030/800/600', assignedTo: ['c2'] },
  { id: '20', title: 'Client2 - Photo 2', src: 'https://picsum.photos/id/1031/800/600', assignedTo: ['c2'] },
  { id: '21', title: 'Client2 - Photo 3', src: 'https://picsum.photos/id/1032/800/600', assignedTo: ['c2'] },
  { id: '22', title: 'Client2 - Photo 4', src: 'https://picsum.photos/id/1033/800/600', assignedTo: ['c2'] },
  { id: '23', title: 'Client2 - Photo 5', src: 'https://picsum.photos/id/1034/800/600', assignedTo: ['c2'] },
  { id: '24', title: 'Client2 - Photo 6', src: 'https://picsum.photos/id/1035/800/600', assignedTo: ['c2'] },
]

const typeDefs = gql`
  enum Role {
    ADMIN
    CUSTOMER
  }

  type User {
    id: ID!
    name: String!
    role: Role!
  }

  type Photo {
    id: ID!
    title: String!
    src: String!
    assignedTo: [ID!]!
  }

  type Query {
    users: [User!]!
    photos: [Photo!]!            # admin: all photos
    photosForUser(userId: ID!): [Photo!]!  # photos assigned to a user
    publicPhotos: [Photo!]!      # photos with no assigned customers (portfolio)
  }

  type Mutation {
    addPhoto(title: String!, src: String!): Photo!     # admin only
    assignPhoto(photoId: ID!, userId: ID!): Photo!    # admin only
  }
`

// Simple helper for id generation
let nextPhotoId = photos.length + 1
const genId = () => String(nextPhotoId++)

const resolvers = {
  Query: {
    users: () => users,
    photos: (_: any, __: any, context: any) => {
      // Only admin can fetch all photos
      if (context.user && context.user.role === 'ADMIN') return photos
      // otherwise return empty or restrict; require explicit photosForUser for non-admin
      return []
    },
    photosForUser: (_: any, { userId }: { userId: string }) => {
      return photos.filter((p) => p.assignedTo.includes(userId))
    },
    publicPhotos: () => {
      return photos.filter((p) => p.assignedTo.length === 0)
    },
  },
  Mutation: {
    addPhoto: (_: any, { title, src }: { title: string; src: string }, context: any) => {
      if (!context.user || context.user.role !== 'ADMIN') {
        throw new Error('Not authorized: admin only')
      }
      const newPhoto = { id: genId(), title, src, assignedTo: [] }
      photos.push(newPhoto)
      return newPhoto
    },
    assignPhoto: (_: any, { photoId, userId }: { photoId: string; userId: string }, context: any) => {
      if (!context.user || context.user.role !== 'ADMIN') {
        throw new Error('Not authorized: admin only')
      }
      const photo = photos.find((p) => p.id === photoId)
      if (!photo) throw new Error('Photo not found')
      if (!users.find((u) => u.id === userId)) throw new Error('User not found')
      if (!photo.assignedTo.includes(userId)) photo.assignedTo.push(userId)
      return photo
    },
  },
}

// Read acting user from headers (development convenience only)
const server = new ApolloServer({
  typeDefs,
  resolvers,
  context: ({ req }) => {
    const userId = req.headers['x-user-id'] as string | undefined
    const userRole = req.headers['x-user-role'] as string | undefined
    const user = userId ? users.find((u) => u.id === userId) : undefined
    // if headers provide role but userId not found, still allow header-driven role for quick testing
    return { user: user || (userId ? { id: userId, role: userRole || 'CUSTOMER' } : undefined) }
  },
})

server.listen({ port: 4000 }).then(({ url }) => {
  console.log(`🚀 Server ready at ${url}`)
})
