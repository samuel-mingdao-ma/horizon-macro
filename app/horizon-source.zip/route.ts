// The full reproducible archive exceeds the hosting limit for a single static asset.
export function GET() {
  return Response.redirect('https://raw.githubusercontent.com/samuel-mingdao-ma/horizon-macro/main/archives/horizon-source.zip', 307);
}
