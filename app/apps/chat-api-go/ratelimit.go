package chatapi

import (
	"math"
	"sync"
	"time"
)

type rateBucket struct {
	windowStart time.Time
	count       int
}

type RateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	now     func() time.Time
	buckets map[string]*rateBucket
}

func NewRateLimiter(limit int, window time.Duration, now func() time.Time) *RateLimiter {
	if limit <= 0 {
		limit = DefaultRateLimitPerMin
	}
	if window <= 0 {
		window = time.Minute
	}
	if now == nil {
		now = time.Now
	}
	return &RateLimiter{
		limit:   limit,
		window:  window,
		now:     now,
		buckets: make(map[string]*rateBucket),
	}
}

func (r *RateLimiter) Allow(key string) (bool, int) {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := r.now().UTC()
	if len(r.buckets) > 4096 {
		for k, b := range r.buckets {
			if now.Sub(b.windowStart) >= r.window {
				delete(r.buckets, k)
			}
		}
	}

	b, ok := r.buckets[key]
	if !ok || now.Sub(b.windowStart) >= r.window {
		r.buckets[key] = &rateBucket{
			windowStart: now,
			count:       1,
		}
		return true, 0
	}

	if b.count >= r.limit {
		remaining := r.window - now.Sub(b.windowStart)
		retrySec := int(math.Ceil(remaining.Seconds()))
		if retrySec < 1 {
			retrySec = 1
		}
		return false, retrySec
	}

	b.count++
	return true, 0
}
