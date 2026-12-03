const port = process.env.PORT ?? '3000';

try {
  const response = await fetch(`http://localhost:${port}/health`);
  if (!response.ok) {
    throw new Error(`Health check returned HTTP ${response.status}`);
  }

  const result = await response.json();
  if (result.status !== 'ok') {
    throw new Error(`Unexpected health response: ${JSON.stringify(result)}`);
  }

  console.log(JSON.stringify(result));
} catch (error) {
  console.error(`Health check failed: ${error.message}`);
  process.exitCode = 1;
}
