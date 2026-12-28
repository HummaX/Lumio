package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func makeTestHS256JWT(sub, sid, typ string, exp int64, secret string) string {
	hdr := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	payloadMap := map[string]any{"sub": sub, "sid": sid, "exp": exp}
	if typ != "" {
		payloadMap["typ"] = typ
	}
	payloadBytes, _ := json.Marshal(payloadMap)
	payload := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signingInput := hdr + "." + payload
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(signingInput))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return signingInput + "." + sig
}

func TestHMACAndJWTParity(t *testing.T) {
	secret := "test-secret-key-at-least-32-chars"
	now := int64(1797500000)
	exp := "1797500900"
	sig := mediaSigDigest("vid-123", "alice", exp, "media", secret)

	if !verifySignedMediaParams("vid-123", "alice", exp, sig, "media", secret, now) {
		t.Fatal("expected valid signed media params to verify")
	}
	if verifySignedMediaParams("vid-999", "alice", exp, sig, "media", secret, now) {
		t.Fatal("expected mismatched video_id to fail")
	}
	if verifySignedMediaParams("vid-123", "alice", exp, sig, "hls", secret, now) {
		t.Fatal("expected mismatched scope to fail")
	}
	if verifySignedMediaParams("vid-123", "alice", exp, sig, "media", secret, now+1000) {
		t.Fatal("expected expired signed media params to fail")
	}

	tok := makeTestHS256JWT("alice", "sess-1", "", now+3600, secret)
	sub, sid, ok := verifyHS256JWT(tok, secret, now)
	if !ok || sub != "alice" || sid != "sess-1" {
		t.Fatalf("unexpected JWT result: ok=%v sub=%q sid=%q", ok, sub, sid)
	}
	refreshTok := makeTestHS256JWT("alice", "sess-1", "refresh", now+3600, secret)
	if _, _, ok := verifyHS256JWT(refreshTok, secret, now); ok {
		t.Fatal("expected refresh token to be rejected")
	}
	expiredTok := makeTestHS256JWT("alice", "sess-1", "", now-10, secret)
	if _, _, ok := verifyHS256JWT(expiredTok, secret, now); ok {
		t.Fatal("expected expired JWT to be rejected")
	}
}

func TestSelectByteRangeAndSafePath(t *testing.T) {
	start, end, partial, err := selectByteRange("", false, 100, 16)
	if err != nil || partial || start != 0 || end != 0 {
		t.Fatalf("expected full non-range response, got %d-%d partial=%v err=%v", start, end, partial, err)
	}
	start, end, partial, err = selectByteRange("bytes=10-", true, 100, 16)
	if err != nil || !partial || start != 10 || end != 25 {
		t.Fatalf("expected capped open range 10-25, got %d-%d err=%v", start, end, err)
	}
	start, end, partial, err = selectByteRange("bytes=-20", true, 100, 16)
	if err != nil || !partial || start != 84 || end != 99 {
		t.Fatalf("expected suffix cap 84-99, got %d-%d err=%v", start, end, err)
	}
	if _, _, _, err := selectByteRange("bytes=200-300", true, 100, 16); err == nil {
		t.Fatal("expected out-of-bounds range error")
	}

	root := t.TempDir()
	outside := t.TempDir()
	insideFile := filepath.Join(root, "ok.mp4")
	outsideFile := filepath.Join(outside, "secret.mp4")
	_ = os.WriteFile(insideFile, []byte("ok"), 0600)
	_ = os.WriteFile(outsideFile, []byte("secret"), 0600)

	if _, err := safePathWithin(insideFile, root); err != nil {
		t.Fatalf("expected insideFile to pass, got %v", err)
	}
	if _, err := safePathWithin(outsideFile, root); err == nil {
		t.Fatal("expected outsideFile traversal to be blocked")
	}
}

func TestGoStreamerHandlersEndToEnd(t *testing.T) {
	secret := "test-secret-key-at-least-32-chars"
	expectedInternal := computeInternalSecret(secret)
	storageRoot := t.TempDir()
	hlsRoot := t.TempDir()

	videoPath := filepath.Join(storageRoot, "videos", "vid1.mp4")
	_ = os.MkdirAll(filepath.Dir(videoPath), 0755)
	_ = os.WriteFile(videoPath, []byte("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"), 0644)

	metaDir := filepath.Join(storageRoot, "metadata", "vid1")
	_ = os.MkdirAll(metaDir, 0755)
	_ = os.WriteFile(filepath.Join(metaDir, "poster.jpg"), []byte("JPEGDATA"), 0644)
	_ = os.WriteFile(filepath.Join(metaDir, "poster.webp"), []byte("WEBPDATA"), 0644)

	hlsDir := filepath.Join(hlsRoot, "sess123")
	_ = os.MkdirAll(hlsDir, 0755)
	_ = os.WriteFile(filepath.Join(hlsDir, "seg_0000.m4s"), []byte("M4SSEGMENTBYTES"), 0644)

	var proxyHits atomic.Int32
	mockBackend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/internal/stream-resolve" {
			if r.Header.Get("X-Internal-Auth") != expectedInternal {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			kind := r.URL.Query().Get("kind")
			id := r.URL.Query().Get("id")
			switch kind {
			case "video":
				if id == "vid1" {
					_ = json.NewEncoder(w).Encode(resolveResult{
						Allowed:            true,
						LocalPath:          videoPath,
						MimeType:           "video/mp4",
						ETag:               `"vid1-36"`,
						ContentDisposition: `attachment; filename="vid1.mp4"`,
					})
					return
				}
				if id == "cloud1" {
					_ = json.NewEncoder(w).Encode(resolveResult{Allowed: true, FallbackProxy: true})
					return
				}
			case "metadata":
				_ = json.NewEncoder(w).Encode(resolveResult{
					Allowed:   true,
					LocalPath: filepath.Join(metaDir, "poster.jpg"),
					WebPPath:  filepath.Join(metaDir, "poster.webp"),
				})
				return
			case "hls":
				_ = json.NewEncoder(w).Encode(resolveResult{
					Allowed:    true,
					SessionDir: hlsDir,
				})
				return
			}
			_ = json.NewEncoder(w).Encode(resolveResult{Allowed: false, StatusCode: 404, Detail: "Not found"})
			return
		}
		proxyHits.Add(1)
		w.Header().Set("X-Upstream", "fastapi")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("PROXIED:" + r.URL.Path))
	}))
	defer mockBackend.Close()

	srv, err := newStreamerServer(streamerConfig{
		BackendURL:       mockBackend.URL,
		JWTSecretKey:     secret,
		StorageDir:       storageRoot,
		HLSRamDir:        hlsRoot,
		DisableAuth:      false,
		StreamBurstBytes: 10,
	})
	if err != nil {
		t.Fatalf("newStreamerServer failed: %v", err)
	}
	fixedNow := time.Unix(1797500000, 0)
	srv.nowFn = func() time.Time { return fixedNow }

	exp := fmt.Sprintf("%d", fixedNow.Unix()+300)
	sigVid1 := mediaSigDigest("vid1", "alice", exp, "media", secret)
	sigCloud := mediaSigDigest("cloud1", "alice", exp, "media", secret)
	sigHLS := mediaSigDigest("sess123", "alice", exp, "hls", secret)

	// 1. Unauthenticated stream request rejected
	recUnauth := httptest.NewRecorder()
	srv.ServeHTTP(recUnauth, httptest.NewRequest(http.MethodGet, "/api/media/vid1/stream", nil))
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauth request, got %d", recUnauth.Code)
	}

	// 2. Local Range 206 stream served directly by Go with 10-byte cap
	reqRange := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/vid1/stream?u=alice&exp=%s&sig=%s", exp, sigVid1), nil)
	reqRange.Header.Set("Range", "bytes=5-")
	recRange := httptest.NewRecorder()
	srv.ServeHTTP(recRange, reqRange)
	if recRange.Code != http.StatusPartialContent {
		t.Fatalf("expected 206, got %d (%s)", recRange.Code, recRange.Body.String())
	}
	if recRange.Header().Get("X-Served-By") != "go-streamer" {
		t.Fatalf("expected X-Served-By=go-streamer, got %q", recRange.Header().Get("X-Served-By"))
	}
	if recRange.Body.String() != "56789ABCDE" {
		t.Fatalf("unexpected ranged body: %q", recRange.Body.String())
	}
	if recRange.Header().Get("Content-Range") != "bytes 5-14/36" {
		t.Fatalf("unexpected Content-Range: %q", recRange.Header().Get("Content-Range"))
	}

	// 3. Download flag attaches Content-Disposition + no-store
	reqDl := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/vid1/stream?download=1&u=alice&exp=%s&sig=%s", exp, sigVid1), nil)
	recDl := httptest.NewRecorder()
	srv.ServeHTTP(recDl, reqDl)
	if recDl.Code != http.StatusOK || !strings.Contains(recDl.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("expected download disposition, got code=%d disp=%q", recDl.Code, recDl.Header().Get("Content-Disposition"))
	}

	// 4. Cloud-only video transparently falls back to FastAPI proxy
	reqCloud := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/cloud1/stream?u=alice&exp=%s&sig=%s", exp, sigCloud), nil)
	recCloud := httptest.NewRecorder()
	srv.ServeHTTP(recCloud, reqCloud)
	if recCloud.Header().Get("X-Upstream") != "fastapi" || !strings.Contains(recCloud.Body.String(), "PROXIED:/api/media/cloud1/stream") {
		t.Fatalf("expected proxy fallback for cloud1, got %d %q", recCloud.Code, recCloud.Body.String())
	}

	// 5. Metadata poster negotiates WebP when Accept includes image/webp
	reqPoster := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/metadata/vid1/poster.jpg?u=alice&exp=%s&sig=%s", exp, sigVid1), nil)
	reqPoster.Header.Set("Accept", "image/webp,image/png,*/*")
	recPoster := httptest.NewRecorder()
	srv.ServeHTTP(recPoster, reqPoster)
	if recPoster.Code != http.StatusOK || recPoster.Body.String() != "WEBPDATA" || recPoster.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("expected WebP poster negotiation, got code=%d type=%q body=%q", recPoster.Code, recPoster.Header().Get("Content-Type"), recPoster.Body.String())
	}

	// 6. HLS segment served directly from RAM, playlist.m3u8 proxied to FastAPI
	reqSeg := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/hls/sess123/seg_0000.m4s?u=alice&exp=%s&sig=%s", exp, sigHLS), nil)
	recSeg := httptest.NewRecorder()
	srv.ServeHTTP(recSeg, reqSeg)
	if recSeg.Code != http.StatusOK || recSeg.Body.String() != "M4SSEGMENTBYTES" || recSeg.Header().Get("X-Served-By") != "go-streamer" {
		t.Fatalf("expected direct HLS segment, got code=%d body=%q", recSeg.Code, recSeg.Body.String())
	}

	reqPl := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/hls/sess123/playlist.m3u8?u=alice&exp=%s&sig=%s", exp, sigHLS), nil)
	recPl := httptest.NewRecorder()
	srv.ServeHTTP(recPl, reqPl)
	if recPl.Header().Get("X-Upstream") != "fastapi" {
		t.Fatal("expected playlist.m3u8 to proxy to FastAPI")
	}

	// 7. Health endpoint reports connected + counters
	recHealth := httptest.NewRecorder()
	srv.ServeHTTP(recHealth, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if recHealth.Code != http.StatusOK || !strings.Contains(recHealth.Body.String(), `"engine":"go-streamer"`) {
		t.Fatalf("unexpected /healthz output: %d %s", recHealth.Code, recHealth.Body.String())
	}
	if proxyHits.Load() < 2 {
		t.Fatalf("expected at least 2 proxied fallbacks, got %d", proxyHits.Load())
	}
}

func TestGoStreamerDriveStreamEndToEnd(t *testing.T) {
	secret := "test-secret-key-at-least-32-chars"
	expectedInternal := computeInternalSecret(secret)
	storageRoot := t.TempDir()
	hlsRoot := t.TempDir()

	var driveCalls atomic.Int32
	var driveHeadCalls atomic.Int32
	var driveSawGzipAccept atomic.Int32
	var cdnSawAuth atomic.Int32
	var cdnCalls atomic.Int32
	var driveStatusMode atomic.Int32
	driveStatusMode.Store(http.StatusPartialContent)

	mockCDN := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cdnCalls.Add(1)
		if r.Header.Get("Authorization") != "" {
			cdnSawAuth.Add(1)
		}
		if r.Header.Get("Range") == "bytes=2-5" {
			w.Header().Set("Content-Type", "video/mp4")
			w.Header().Set("Content-Range", "bytes 2-5/36")
			w.Header().Set("Content-Length", "4")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write([]byte("2345"))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("CDNOK"))
	}))
	defer mockCDN.Close()

	mockDrive := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		driveCalls.Add(1)
		if strings.Contains(strings.ToLower(r.Header.Get("Accept-Encoding")), "gzip") {
			driveSawGzipAccept.Add(1)
		}
		if r.Method == http.MethodHead {
			driveHeadCalls.Add(1)
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if r.Header.Get("Authorization") != "Bearer ya29.test-drive-token" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"unauthorized"}`))
			return
		}
		switch int(driveStatusMode.Load()) {
		case http.StatusFound:
			w.Header().Set("Location", mockCDN.URL+"/signed-media-blob")
			w.WriteHeader(http.StatusFound)
			return
		case http.StatusTooManyRequests:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":"rateLimitExceeded"}`))
			return
		case http.StatusRequestedRangeNotSatisfiable:
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Content-Range", "bytes */36")
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			_, _ = w.Write([]byte(`{"error":"rangeNotSatisfiable"}`))
			return
		case http.StatusNotFound:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":"notFound"}`))
			return
		}
		if r.Header.Get("Range") == "bytes=4-9" {
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("Content-Range", "bytes 4-9/36")
			w.Header().Set("Content-Length", "6")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write([]byte("456789"))
			return
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Length", "10")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("0123456789"))
	}))
	defer mockDrive.Close()

	var resolveCalls atomic.Int32
	var proxyHits atomic.Int32
	mockBackend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/internal/stream-resolve" {
			if r.Header.Get("X-Internal-Auth") != expectedInternal {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			resolveCalls.Add(1)
			id := r.URL.Query().Get("id")
			if id == "deniedFile" {
				_ = json.NewEncoder(w).Encode(resolveResult{
					Allowed:    false,
					StatusCode: http.StatusForbidden,
					Detail:     "Google Drive access required.",
				})
				return
			}
			_ = json.NewEncoder(w).Encode(resolveResult{
				Allowed:            true,
				FallbackProxy:      false,
				UpstreamURL:        mockDrive.URL + "/drive/v3/files/" + id + "?alt=media&supportsAllDrives=true",
				UpstreamBearer:     "ya29.test-drive-token",
				MimeType:           "video/mp4",
				ContentDisposition: `attachment; filename="Movie.mp4"; filename*=UTF-8''Movie.mp4`,
			})
			return
		}
		proxyHits.Add(1)
		w.Header().Set("X-Upstream", "fastapi-drive")
		if r.Method == http.MethodHead {
			w.Header().Set("Content-Length", "36")
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("PROXIED:" + r.URL.Path))
	}))
	defer mockBackend.Close()

	srv, err := newStreamerServer(streamerConfig{
		BackendURL:       mockBackend.URL,
		JWTSecretKey:     secret,
		StorageDir:       storageRoot,
		HLSRamDir:        hlsRoot,
		DisableAuth:      false,
		StreamBurstBytes: 1024,
	})
	if err != nil {
		t.Fatalf("newStreamerServer failed: %v", err)
	}
	srv.driveUpstreamPrefix = mockDrive.URL + "/drive/v3/files/"
	fixedNow := time.Unix(1797500000, 0)
	srv.nowFn = func() time.Time { return fixedNow }

	exp := fmt.Sprintf("%d", fixedNow.Unix()+300)
	sigDrive := mediaSigDigest("gdFile123", "alice", exp, "media", secret)
	sigDenied := mediaSigDigest("deniedFile", "alice", exp, "media", secret)

	// 1. Direct 206 Range streaming from Google Drive with download=1 disposition
	reqRange := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?download=1&u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	)
	reqRange.Header.Set("Range", "bytes=4-9")
	recRange := httptest.NewRecorder()
	srv.ServeHTTP(recRange, reqRange)
	if recRange.Code != http.StatusPartialContent {
		t.Fatalf("expected 206 from direct Drive stream, got %d (%s)", recRange.Code, recRange.Body.String())
	}
	if recRange.Header().Get("X-Served-By") != "go-streamer-drive" {
		t.Fatalf("expected X-Served-By=go-streamer-drive, got %q", recRange.Header().Get("X-Served-By"))
	}
	if recRange.Header().Get("Content-Type") != "video/mp4" {
		t.Fatalf("expected resolved video/mp4 Content-Type, got %q", recRange.Header().Get("Content-Type"))
	}
	if !strings.Contains(recRange.Header().Get("Content-Disposition"), `filename="Movie.mp4"`) {
		t.Fatalf("expected attachment Content-Disposition, got %q", recRange.Header().Get("Content-Disposition"))
	}
	if recRange.Header().Get("Content-Range") != "bytes 4-9/36" || recRange.Body.String() != "456789" {
		t.Fatalf("unexpected Drive range response: cr=%q body=%q", recRange.Header().Get("Content-Range"), recRange.Body.String())
	}

	// 2. HEAD delegates to FastAPI without hitting Google Drive ?alt=media
	reqHead := httptest.NewRequest(
		http.MethodHead,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	)
	recHead := httptest.NewRecorder()
	srv.ServeHTTP(recHead, reqHead)
	if recHead.Code != http.StatusOK || recHead.Header().Get("X-Upstream") != "fastapi-drive" || driveHeadCalls.Load() != 0 {
		t.Fatalf("expected HEAD to proxy to FastAPI without hitting Drive (code=%d upstream=%q driveHeadCalls=%d)", recHead.Code, recHead.Header().Get("X-Upstream"), driveHeadCalls.Load())
	}

	// 3. Upstream 416 preserves Content-Range and does not leak Google JSON error body as video/mp4
	driveStatusMode.Store(http.StatusRequestedRangeNotSatisfiable)
	req416 := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	)
	req416.Header.Set("Range", "bytes=999-")
	rec416 := httptest.NewRecorder()
	srv.ServeHTTP(rec416, req416)
	if rec416.Code != http.StatusRequestedRangeNotSatisfiable || rec416.Header().Get("Content-Range") != "bytes */36" || rec416.Body.Len() != 0 {
		t.Fatalf("unexpected 416 handling: code=%d cr=%q body=%q", rec416.Code, rec416.Header().Get("Content-Range"), rec416.Body.String())
	}

	// 4. Upstream 429 evicts cache and falls back cleanly to FastAPI proxy
	driveStatusMode.Store(http.StatusTooManyRequests)
	beforeResolve := resolveCalls.Load()
	req429 := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	)
	rec429 := httptest.NewRecorder()
	srv.ServeHTTP(rec429, req429)
	if rec429.Code != http.StatusOK || rec429.Header().Get("X-Upstream") != "fastapi-drive" {
		t.Fatalf("expected 429 fallback to FastAPI, got code=%d upstream=%q", rec429.Code, rec429.Header().Get("X-Upstream"))
	}
	// Next request must re-resolve (cache was evicted on 429)
	driveStatusMode.Store(http.StatusOK)
	reqAfterEvict := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	)
	recAfterEvict := httptest.NewRecorder()
	srv.ServeHTTP(recAfterEvict, reqAfterEvict)
	if recAfterEvict.Code != http.StatusOK || resolveCalls.Load() <= beforeResolve {
		t.Fatalf("expected cache eviction after 429 to trigger fresh resolve (before=%d after=%d code=%d)", beforeResolve, resolveCalls.Load(), recAfterEvict.Code)
	}

	// 5. Upstream 404 returns JSON 404 directly
	driveStatusMode.Store(http.StatusNotFound)
	req404 := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	)
	rec404 := httptest.NewRecorder()
	srv.ServeHTTP(rec404, req404)
	if rec404.Code != http.StatusNotFound || !strings.Contains(rec404.Body.String(), "Remote media file not found") {
		t.Fatalf("expected JSON 404 on Drive 404, got code=%d body=%q", rec404.Code, rec404.Body.String())
	}

	// 6. Denied permission returns 403 directly without hitting Drive or proxy
	reqDenied := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/deniedFile/stream?u=alice&exp=%s&sig=%s", exp, sigDenied),
		nil,
	)
	recDenied := httptest.NewRecorder()
	srv.ServeHTTP(recDenied, reqDenied)
	if recDenied.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for denied Drive user, got %d", recDenied.Code)
	}

	// 7. Cross-host 302 redirect (e.g. googleapis -> googleusercontent) strips Authorization & preserves Range
	driveStatusMode.Store(http.StatusFound)
	reqRedirect := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	)
	reqRedirect.Header.Set("Range", "bytes=2-5")
	recRedirect := httptest.NewRecorder()
	srv.ServeHTTP(recRedirect, reqRedirect)
	if recRedirect.Code != http.StatusPartialContent || recRedirect.Body.String() != "2345" {
		t.Fatalf("expected 206 redirected body '2345', got code=%d body=%q", recRedirect.Code, recRedirect.Body.String())
	}
	if cdnCalls.Load() != 1 || cdnSawAuth.Load() != 0 {
		t.Fatalf("expected CDN redirect without Authorization leakage, got cdnCalls=%d cdnSawAuth=%d", cdnCalls.Load(), cdnSawAuth.Load())
	}

	// 8. Cancelled client context aborts cleanly without invoking FastAPI fallback proxy
	proxyBeforeCancel := proxyHits.Load()
	cancelCtx, cancelFn := context.WithCancel(context.Background())
	cancelFn()
	reqCanceled := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/api/sync/accounts/primary/files/gdFile123/stream?u=alice&exp=%s&sig=%s", exp, sigDrive),
		nil,
	).WithContext(cancelCtx)
	recCanceled := httptest.NewRecorder()
	srv.ServeHTTP(recCanceled, reqCanceled)
	if proxyHits.Load() != proxyBeforeCancel {
		t.Fatalf("expected cancelled request not to trigger fallback proxy (before=%d after=%d)", proxyBeforeCancel, proxyHits.Load())
	}

	if driveSawGzipAccept.Load() != 0 {
		t.Fatalf("expected DisableCompression=true (zero Accept-Encoding: gzip sent to Drive), got %d", driveSawGzipAccept.Load())
	}
	if driveCalls.Load() < 5 || proxyHits.Load() < 2 {
		t.Fatalf("expected Drive and proxy fallback invocations, got driveCalls=%d proxyHits=%d", driveCalls.Load(), proxyHits.Load())
	}
}

func TestEtagNotModifiedAndPostEvictFallback(t *testing.T) {
	storageDir := t.TempDir()
	videosDir := filepath.Join(storageDir, "videos")
	if err := os.MkdirAll(videosDir, 0o755); err != nil {
		t.Fatal(err)
	}
	vidPath := filepath.Join(videosDir, "evictme.mp4")
	if err := os.WriteFile(vidPath, []byte("0123456789abcdef"), 0o644); err != nil {
		t.Fatal(err)
	}

	var fallbackHits atomic.Int32
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/internal/stream-resolve" {
			writeJSON(w, http.StatusOK, resolveResult{
				Allowed:   true,
				LocalPath: vidPath,
				MimeType:  "video/mp4",
				ETag:      `"evict-etag-1"`,
			})
			return
		}
		fallbackHits.Add(1)
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write([]byte("cloud-stream"))
	}))
	defer backend.Close()

	srv, err := newStreamerServer(streamerConfig{
		BackendURL:       backend.URL,
		JWTSecretKey:     "test-secret-key-at-least-32-bytes-long",
		StorageDir:       storageDir,
		HLSRamDir:        t.TempDir(),
		DisableAuth:      true,
		StreamBurstBytes: 1024,
	})
	if err != nil {
		t.Fatal(err)
	}

	// 1. Initial GET populates resolveCache and returns 200 with ETag
	req1 := httptest.NewRequest(http.MethodGet, "/api/media/vid_evict/stream", nil)
	rec1 := httptest.NewRecorder()
	srv.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusOK || rec1.Header().Get("ETag") != `"evict-etag-1"` {
		t.Fatalf("expected 200 with ETag, got code=%d etag=%q", rec1.Code, rec1.Header().Get("ETag"))
	}

	// 2. Non-Range request with matching If-None-Match returns 304 Not Modified
	req304 := httptest.NewRequest(http.MethodGet, "/api/media/vid_evict/stream", nil)
	req304.Header.Set("If-None-Match", `"evict-etag-1"`)
	rec304 := httptest.NewRecorder()
	srv.ServeHTTP(rec304, req304)
	if rec304.Code != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified, got %d", rec304.Code)
	}

	// 3. Evict file from disk while resolveCache still holds LocalPath -> seamlessly falls back to FastAPI
	if err := os.Remove(vidPath); err != nil {
		t.Fatal(err)
	}
	reqEvicted := httptest.NewRequest(http.MethodGet, "/api/media/vid_evict/stream", nil)
	recEvicted := httptest.NewRecorder()
	srv.ServeHTTP(recEvicted, reqEvicted)
	if recEvicted.Code != http.StatusPartialContent || recEvicted.Body.String() != "cloud-stream" {
		t.Fatalf("expected seamless fallback to cloud stream after eviction, got code=%d body=%q", recEvicted.Code, recEvicted.Body.String())
	}
	if fallbackHits.Load() != 1 {
		t.Fatalf("expected 1 fallback hit, got %d", fallbackHits.Load())
	}
}
