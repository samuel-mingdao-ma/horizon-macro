export function GET() {
  // GitHub assembles the source and the most recent scheduled data from the same commit.
  return Response.redirect('https://codeload.github.com/samuel-mingdao-ma/horizon-macro/zip/refs/heads/main', 307);
}
