<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Tables used by the AI service memory (ai-service/memory.py).
 * The AI service reads and writes them directly, always filtered by
 * company_id and client_id.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('ai_episodes', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('company_id');
            $table->unsignedBigInteger('client_id');
            $table->longText('request');
            $table->longText('output');
            $table->string('status', 20)->default('pending');
            $table->text('feedback')->nullable();
            $table->timestamp('created_at')->useCurrent();

            $table->index(['company_id', 'client_id', 'id'], 'ai_episodes_tenant_idx');
        });

        Schema::create('ai_messages', function (Blueprint $table) {
            $table->id();
            $table->string('conversation_id', 100);
            $table->unsignedBigInteger('company_id');
            $table->unsignedBigInteger('client_id');
            $table->string('role', 20);
            $table->longText('content');
            $table->timestamp('created_at')->useCurrent();

            $table->index(['conversation_id', 'company_id'], 'ai_messages_conversation_idx');
            $table->index(['company_id', 'client_id', 'created_at'], 'ai_messages_tenant_idx');
        });

        Schema::create('ai_client_profiles', function (Blueprint $table) {
            $table->unsignedBigInteger('company_id');
            $table->unsignedBigInteger('client_id');
            $table->string('client_name')->default('');
            $table->string('industry')->default('');
            $table->text('brand_tone');
            $table->text('audience');
            $table->text('platforms');
            $table->text('avoid');

            $table->primary(['company_id', 'client_id']);
        });

        Schema::create('ai_client_rules', function (Blueprint $table) {
            $table->unsignedBigInteger('company_id');
            $table->unsignedBigInteger('client_id');
            $table->longText('rules');
            $table->unsignedBigInteger('last_episode_id')->default(0);

            $table->primary(['company_id', 'client_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ai_client_rules');
        Schema::dropIfExists('ai_client_profiles');
        Schema::dropIfExists('ai_messages');
        Schema::dropIfExists('ai_episodes');
    }
};