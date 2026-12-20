package auth

import (
	"context"
	"errors"
	"net/netip"
	"time"

	"github.com/domyshev-labs/health-hub/api/internal/sso"
)

type SSOUsers interface {
	SSOUser(context.Context, string) (User, error)
}
type SSOService struct {
	client *sso.Client
	users  SSOUsers
}

func NewSSOService(client *sso.Client, users SSOUsers) *SSOService {
	return &SSOService{client: client, users: users}
}
func (s *SSOService) RequestCode(ctx context.Context, email string, _ netip.Addr) error {
	err := s.client.Request(ctx, email)
	if errors.Is(err, sso.ErrRateLimited) {
		return ErrRateLimited
	}
	return err
}
func (s *SSOService) VerifyCode(ctx context.Context, email, code string, _ netip.Addr, _ string) (VerifyResult, error) {
	i, err := s.client.Verify(ctx, email, code)
	if errors.Is(err, sso.ErrUnauthorized) {
		return VerifyResult{}, ErrInvalidOrExpiredCode
	}
	if err != nil {
		return VerifyResult{}, err
	}
	u, err := s.users.SSOUser(ctx, i.Email)
	if err != nil {
		return VerifyResult{}, err
	}
	return VerifyResult{User: u, Token: i.Token, ExpiresAt: time.Unix(i.ExpiresAt, 0)}, nil
}
func (s *SSOService) Authenticate(ctx context.Context, token string) (User, error) {
	i, err := s.client.Session(ctx, token)
	if errors.Is(err, sso.ErrUnauthorized) {
		return User{}, ErrUnauthenticated
	}
	if err != nil {
		return User{}, err
	}
	return s.users.SSOUser(ctx, i.Email)
}
func (s *SSOService) Logout(ctx context.Context, token string) error {
	return s.client.Logout(ctx, token)
}
