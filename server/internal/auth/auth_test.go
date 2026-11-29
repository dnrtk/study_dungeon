package auth

import "testing"

func TestHashVerify(t *testing.T) {
	p := Params{Memory: 1024, Time: 1, Threads: 1, KeyLen: 16}
	h, err := Hash("secret", p)
	if err != nil {
		t.Fatal(err)
	}
	if !Verify("secret", h) || Verify("wrong", h) || Verify("secret", "garbage") {
		t.Fatal("verify")
	}
	tok, hash, err := NewToken()
	if err != nil || TokenHash(tok) != hash {
		t.Fatal("token")
	}
}
