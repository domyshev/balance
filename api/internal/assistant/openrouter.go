package assistant

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const openRouterURL = "https://openrouter.ai/api/v1/chat/completions"

type OpenRouter struct {
	apiKey string
	model  string
	client *http.Client
}

func NewOpenRouter(apiKey, model string) *OpenRouter {
	return &OpenRouter{apiKey: apiKey, model: model, client: &http.Client{
		Timeout:       75 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

type toolCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type inputMessage struct {
	Role             string          `json:"role"`
	Content          any             `json:"content"`
	Calls            []toolCall      `json:"tool_calls,omitempty"`
	ToolCall         string          `json:"tool_call_id,omitempty"`
	ReasoningDetails json.RawMessage `json:"reasoning_details,omitempty"`
}

type modelMessage struct {
	Content          string          `json:"content"`
	Calls            []toolCall      `json:"tool_calls"`
	ReasoningDetails json.RawMessage `json:"reasoning_details"`
}

func (o *OpenRouter) Reply(ctx context.Context, prompt string, history []Turn, message string, tools []Tool,
	run func(context.Context, string, json.RawMessage) ToolResult) (string, error) {
	messages := []inputMessage{{Role: "system", Content: prompt}}
	for _, turn := range history {
		if turn.Reply != nil {
			messages = append(messages, inputMessage{Role: "user", Content: turn.Message}, inputMessage{Role: "assistant", Content: *turn.Reply})
		}
	}
	messages = append(messages, inputMessage{Role: "user", Content: message})
	functions := make([]map[string]any, 0, len(tools))
	for _, tool := range tools {
		functions = append(functions, map[string]any{"type": "function", "function": tool})
	}

	remaining := 24
	for range 9 {
		reply, err := o.complete(ctx, messages, functions)
		if err != nil {
			return "", err
		}
		if len(reply.Calls) == 0 {
			if strings.TrimSpace(reply.Content) == "" {
				return "", errors.New("OpenRouter returned an empty reply")
			}
			return reply.Content, nil
		}
		remaining -= len(reply.Calls)
		if remaining < 0 {
			return "", errors.New("assistant tool call limit reached")
		}
		messages = append(messages, inputMessage{Role: "assistant", Content: reply.Content, Calls: reply.Calls, ReasoningDetails: reply.ReasoningDetails})
		var images []map[string]any
		for _, call := range reply.Calls {
			if ctx.Err() != nil {
				return "", ctx.Err()
			}
			if call.Type != "function" || call.ID == "" {
				return "", errors.New("OpenRouter returned an invalid tool call")
			}
			result := run(ctx, call.Function.Name, json.RawMessage(call.Function.Arguments))
			messages = append(messages, inputMessage{Role: "tool", Content: result.Text, ToolCall: call.ID})
			if len(result.Image) != 0 {
				images = append(images, map[string]any{"type": "text", "text": "Image from tool call " + call.ID}, map[string]any{
					"type": "image_url", "image_url": map[string]string{"url": "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(result.Image)},
				})
			}
		}
		if len(images) != 0 {
			messages = append(messages, inputMessage{Role: "user", Content: images})
		}
	}
	return "", errors.New("assistant tool round limit reached")
}

func (o *OpenRouter) complete(ctx context.Context, messages []inputMessage, functions []map[string]any) (modelMessage, error) {
	body, err := json.Marshal(map[string]any{
		"model": o.model, "messages": messages, "tools": functions, "max_tokens": 2400,
		"provider": map[string]bool{"require_parameters": true},
	})
	if err != nil {
		return modelMessage{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, openRouterURL, bytes.NewReader(body))
	if err != nil {
		return modelMessage{}, err
	}
	req.Header.Set("Authorization", "Bearer "+o.apiKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := o.client.Do(req)
	if err != nil {
		return modelMessage{}, errors.New("OpenRouter request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return modelMessage{}, fmt.Errorf("OpenRouter returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		Choices []struct {
			Message modelMessage `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&result); err != nil {
		return modelMessage{}, errors.New("OpenRouter returned an invalid response")
	}
	if len(result.Choices) == 0 {
		return modelMessage{}, errors.New("OpenRouter returned no choices")
	}
	return result.Choices[0].Message, nil
}
