import dotenv from 'dotenv';
import { importCsvFile } from '../src/lib/csv-importer';

dotenv.config({ path: '.env.local' });

function getArgument(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const file = getArgument('--file');
if (!file) throw new Error('Usage: npm run import:csv -- --file "path\\to\\export.csv"');

importCsvFile(file)
  .then((result) => console.log(`Imported ${result.totalRecords} accounts.`))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
