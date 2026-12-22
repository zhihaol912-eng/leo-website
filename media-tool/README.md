# ZH Media Tool v2

Responsive web app for parsing and downloading publicly accessible media that the user is authorized to save.

## Run
```bash
docker build -t zh-media-tool ./media-tool
docker run -p 8080:8080 zh-media-tool
```

## Scope
- yt-dlp generic extraction engine; support varies by platform and may break when providers change.
- Public content only. Does not bypass authentication, paywalls, DRM, or access controls.
- Offers available formats, not a guarantee of the pre-upload original master.
- Watermark-free output only when the provider exposes a clean rendition.
- Download response is streamed to the user's browser; temporary server files are removed after response.

## API
- GET /health
- POST /api/parse {"url":"https://..."}
- POST /api/download?format_id=best {"url":"https://..."}

## Deployment
Configure the deployment root directory as `media-tool`, build from its Dockerfile, and expose port 8080.
