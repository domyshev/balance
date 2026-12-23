package assistant

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestOpenRouterReturnsToolResultsToTheModel(t *testing.T) {
	model := NewOpenRouter("test-key", "test/model")
	calls := 0
	model.client.Transport = assistantRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != openRouterURL || r.Header.Get("Authorization") != "Bearer test-key" {
			t.Fatalf("unexpected provider request")
		}
		var request struct {
			Messages []inputMessage `json:"messages"`
			Tools    []struct {
				Function Tool `json:"function"`
			} `json:"tools"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Fatal(err)
		}
		if len(request.Tools) != 1 || request.Tools[0].Function.Name != "read_food_photo" {
			t.Fatalf("tool definitions were missing: %+v", request.Tools)
		}
		payload := `{"choices":[{"message":{"content":null,"reasoning_details":[{"type":"reasoning.encrypted","data":"test"}],` +
			`"tool_calls":[{"type":"function","id":"photo-call","function":{"name":"read_food_photo","arguments":"{\"kind\":\"meal\"}"}}]}}]}`
		if calls == 1 {
			if len(request.Messages) != 2 || request.Messages[0].Role != "system" || request.Messages[1].Content != "Describe my lunch photo" {
				t.Fatalf("initial messages: %+v", request.Messages)
			}
		} else {
			if len(request.Messages) != 5 || request.Messages[3].Role != "tool" || request.Messages[3].ToolCall != "photo-call" ||
				!strings.Contains(string(request.Messages[2].ReasoningDetails), "reasoning.encrypted") {
				t.Fatalf("tool result or provider continuation missing: %+v", request.Messages)
			}
			imageMessage, err := json.Marshal(request.Messages[4])
			if err != nil || !strings.Contains(string(imageMessage), `"url":"data:image/jpeg;base64,AQID"`) {
				t.Fatalf("photo content missing: %s (%v)", imageMessage, err)
			}
			payload = `{"choices":[{"message":{"content":"Here is your lunch."}}]}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(payload))}, nil
	})

	reply, err := model.Reply(context.Background(), "Balance context", nil, "Describe my lunch photo", []Tool{{Name: "read_food_photo"}},
		func(_ context.Context, name string, args json.RawMessage) ToolResult {
			if name != "read_food_photo" || string(args) != `{"kind":"meal"}` {
				t.Fatalf("unexpected tool call: %s %s", name, args)
			}
			return ToolResult{Text: `{"photoCount":1}`, Image: []byte{1, 2, 3}}
		})
	if err != nil || reply != "Here is your lunch." || calls != 2 {
		t.Fatalf("reply=%q calls=%d err=%v", reply, calls, err)
	}
}

type assistantRoundTrip func(*http.Request) (*http.Response, error)

func (fn assistantRoundTrip) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}
