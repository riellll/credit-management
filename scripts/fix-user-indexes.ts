import connectDB from '../src/lib/mongodb';
import mongoose from 'mongoose';

async function fixUserIndexes() {
  try {
    await connectDB();
    const db = mongoose.connection.db;

    if (!db) {
      throw new Error('Database connection not established');
    }

    console.log('Checking indexes on user collection...');

    const userCollection = db.collection('user');

    // List all indexes
    const indexes = await userCollection.indexes();
    console.log('Current indexes:', JSON.stringify(indexes, null, 2));

    // Drop the problematic id_1 index if it exists
    const idIndexExists = indexes.some((index: any) => index.name === 'id_1');

    if (idIndexExists) {
      console.log('Dropping id_1 index...');
      await userCollection.dropIndex('id_1');
      console.log('✓ Dropped id_1 index');
    } else {
      console.log('ℹ id_1 index does not exist (already fixed or never created)');
    }

    // List indexes after cleanup
    const indexesAfter = await userCollection.indexes();
    console.log('Indexes after cleanup:', JSON.stringify(indexesAfter, null, 2));

    console.log('\n✅ User collection indexes fixed successfully!');
    console.log('You can now try logging in with Google again.');

    process.exit(0);
  } catch (error) {
    console.error('❌ Error fixing indexes:', error);
    process.exit(1);
  }
}

fixUserIndexes();
