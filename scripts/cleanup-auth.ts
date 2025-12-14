import connectDB from '../src/lib/mongodb';
import mongoose from 'mongoose';

async function cleanupAuth() {
  try {
    await connectDB();
    const db = mongoose.connection.db;

    if (!db) {
      throw new Error('Database connection not established');
    }

    console.log('Starting authentication data cleanup...');

    // Clear Better Auth collections
    const collections = ['user', 'session', 'account', 'verification'];

    for (const collectionName of collections) {
      try {
        const collection = db.collection(collectionName);
        const result = await collection.deleteMany({});
        console.log(`✓ Cleared ${collectionName} collection: ${result.deletedCount} documents deleted`);
      } catch (error) {
        console.log(`ℹ Collection ${collectionName} does not exist or is already empty`);
      }
    }

    console.log('\n✅ Authentication data cleanup completed successfully!');
    console.log('You can now sign in with Google to test the onboarding flow.');

    process.exit(0);
  } catch (error) {
    console.error('❌ Error during cleanup:', error);
    process.exit(1);
  }
}

cleanupAuth();
