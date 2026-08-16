import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../.env') });

const TopicSchema = new mongoose.Schema({
    videoUrls: [String]
}, { strict: false });
const Topic = mongoose.model('Topic', TopicSchema, 'topics');

const run = async () => {
    try {
        await mongoose.connect(process.env.MONGODB_URI);


        const topics = await Topic.find({ videoUrls: { $exists: true, $ne: [] } }).lean();

        for (const t of topics) {
            if (t.videoUrls && Array.isArray(t.videoUrls)) {
                const hasProblem = t.videoUrls.some(v => typeof v !== 'string' || v.includes('ObjectId') || v.includes('{') || v.includes('\n'));
                if (hasProblem) {


                }
            }
        }

        const Subject = mongoose.model('Subject', TopicSchema, 'subjects');
        const subjects = await Subject.find({ videoUrls: { $exists: true, $ne: [] } }).lean();

        for (const s of subjects) {
            if (s.videoUrls && Array.isArray(s.videoUrls)) {
                const hasProblem = s.videoUrls.some(v => typeof v !== 'string' || v.includes('ObjectId') || v.includes('{') || v.includes('\n'));
                if (hasProblem) {


                }
            }
        }

        process.exit(0);
    } catch (err) {

        process.exit(1);
    }
};

run();
